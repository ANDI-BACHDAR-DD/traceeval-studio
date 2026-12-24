import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { after } from "next/server";
import { drive, startRun } from "./agents/engine";
import { gemini, requireAi } from "./agents/gemini";
import { asUser, type Actor } from "./db/client";
import { agentRuns, agentWorkflows } from "./db/schema";
import { appUrl } from "./env";
import { AppError } from "./errors";
import type { Caller } from "./keys";
import { callOutside } from "./mcp/outside";
import type { RunStatus } from "./trace/types";
import { isId } from "./workspace";

/** What the API says about a run. The names are part of the contract of version 1: fields may be added, not renamed. */
export type InvokeResult = {
  trace_id: string; status: RunStatus; output: string | null; stop_reason: string | null;
  /** The call that waits for a person, and where to answer it. */
  pending_approval: { tool: string; arguments: Record<string, unknown>; approve_url: string } | null;
  agent: { slug: string; version: string; model: string };
  usage: { model_turns: number; tokens: number; cost_usd: number; duration_ms: number };
  trace_url: string; status_url: string;
};

export async function describeRun(actor: Actor, id: string): Promise<InvokeResult | null> {
  const [run] = !isId(id) ? [] : await asUser(actor, (tx) => tx.select({
    status: agentRuns.status, output: agentRuns.finalOutput, reason: agentRuns.stopReason, pending: agentRuns.pendingToolCall, config: agentRuns.configSnapshot, slug: agentWorkflows.slug,
    turns: agentRuns.totalSteps, tokens: agentRuns.totalTokens, costUsd: agentRuns.totalCostUsd, durationMs: agentRuns.totalDurationMs,
  }).from(agentRuns).innerJoin(agentWorkflows, eq(agentWorkflows.id, agentRuns.workflowId)).where(eq(agentRuns.id, id)));
  if (!run) return null;
  const trace = appUrl(`/dashboard/traces/${id}`);
  return {
    trace_id: id, status: run.status, output: run.output, stop_reason: run.reason, pending_approval: run.pending && { tool: run.pending.name, arguments: run.pending.args, approve_url: trace },
    agent: { slug: run.slug, version: run.config.promptVersion, model: run.config.modelId }, usage: { model_turns: run.turns, tokens: run.tokens, cost_usd: run.costUsd, duration_ms: run.durationMs }, trace_url: trace, status_url: appUrl(`/api/v1/runs/${id}`),
  };
}

/** 200 when it is over, 202 while it works or waits for a person. */
export const respond = (result: InvokeResult) => Response.json(result, { status: result.status === "RUNNING" || result.status === "AWAITING_APPROVAL" ? 202 : 200, headers: { "Cache-Control": "no-store" } });

/** The team behind a slug. A visitor's own comes before a sample with the same name. */
export async function teamBySlug(actor: Actor, slug: string, version?: string): Promise<string> {
  const [team] = await asUser(actor, (tx) => tx.select({ id: agentWorkflows.id, promptVersion: agentWorkflows.promptVersion }).from(agentWorkflows).where(eq(agentWorkflows.slug, slug)).orderBy(agentWorkflows.isSample).limit(1));
  if (!team) throw new AppError(404, "NOT_FOUND", `There is no agent "${slug.slice(0, 80)}" in this workspace.`);
  if (version && version !== team.promptVersion) throw new AppError(409, "VERSION_MISMATCH", `The agent is at ${team.promptVersion}, not ${version.slice(0, 20)}. Test the new version, then change the version you send.`);
  return team.id;
}

type Invocation = { slug: string; input: string; version?: string | undefined; idempotencyKey?: string | undefined };
/** Starts the run of a call. The same key sent again returns the run it started the first time, however the first call ended. */
export async function invoke({ actor, keyId }: Caller, { slug, input, version, idempotencyKey }: Invocation, beforeStart: () => Promise<void>): Promise<{ id: string; repeated: boolean }> {
  const earlier = async () => (idempotencyKey ? (await asUser(actor, (tx) => tx.select({ id: agentRuns.id, goal: agentRuns.goalPrompt }).from(agentRuns).where(and(eq(agentRuns.apiKeyId, keyId), eq(agentRuns.idempotencyKey, idempotencyKey)))))[0] : undefined);
  const same = (run: { id: string; goal: string }) => {
    if (run.goal !== input) throw new AppError(422, "IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was used for another input.");
    return { id: run.id, repeated: true };
  };
  const first = await earlier();
  if (first) return same(first);
  const workflowId = await teamBySlug(actor, slug, version);
  await beforeStart();
  try {
    return { id: await startRun(actor, { workflowId, goal: input, trigger: "API_WEBHOOK", apiKeyId: keyId, idempotencyKey }), repeated: false };
  } catch (error) {
    // Two requests with one key at the same moment: the unique index lets one of them in.
    const winner = await earlier();
    if (winner) return same(winner);
    throw error;
  }
}

/** Works on a run, for as long as the caller may be kept waiting. The rest is done by whoever asks for the run next. */
export const work = (actor: Actor, id: string, budgetMs: number) => drive(actor, id, { source: gemini, outside: callOutside(), budgetMs });

/** Picks up a run that was left in the middle. Nothing runs here without a request, so this is what keeps it going. */
export async function pickUp(actor: Actor, id: string) {
  const [idle] = await asUser(actor, (tx) => tx.select({ id: agentRuns.id }).from(agentRuns).where(and(eq(agentRuns.id, id), eq(agentRuns.status, "RUNNING"), sql`(${agentRuns.leaseUntil} is null or ${agentRuns.leaseUntil} < now())`)));
  if (!idle) return;
  requireAi();
  after(() => work(actor, id, 200_000));
}
