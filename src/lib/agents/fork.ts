import { randomUUID } from "node:crypto";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import { asServer, asUser, idOf, sessionOf, type Actor } from "../db/client";
import { agentRuns, traceSpans } from "../db/schema";
import { AppError } from "../errors";
import { copySandbox, rewindSandbox } from "../sandbox/open";
import { forkPoint } from "../trace/fork";
import type { ForkEdit, Message, PendingToolCall } from "../trace/types";
import { isId } from "../workspace";
import type { WorkflowConfig } from "./config";
import { canonical, nextMove } from "./machine";

/** The step to go on after, and what should be different this time. Whatever is left out stays as it was. */
export type ForkInput = {
  step: number; executorPrompt?: string | undefined; verifierPrompt?: string | undefined; modelId?: string | undefined; maxSteps?: number | undefined;
  /** What the step returned: the result of a tool, or `{ plan: [...] }` of the planner. */
  output?: Record<string, unknown> | undefined;
};

const wrong = (field: string, message: string) => new AppError(400, "INVALID_INPUT", message, { fields: { [field]: message } });

/**
 * Starts a branch: a new run that shares the steps up to `step` and goes its own way from there. It gets a copy of the shop,
 * taken back to how it was after that step. The first run is not touched. Returns the id of the branch.
 *
 * The server does the copying, for a run that the person has been shown to be able to read.
 */
export async function forkRun(actor: Actor, runId: string, input: ForkInput): Promise<string> {
  const [readable] = isId(runId) ? await asUser(actor, (tx) => tx.select({ id: agentRuns.id }).from(agentRuns).where(eq(agentRuns.id, runId))) : [];
  if (!readable) throw new AppError(404, "NOT_FOUND", "This run does not exist any more.");
  const [id, sandboxId] = [randomUUID(), randomUUID()];

  await asServer(async (tx) => {
    // The lock keeps a worker from adding a step or changing the shop between two of the queries below.
    const [run] = await tx.select().from(agentRuns).where(and(eq(agentRuns.id, runId), eq(agentRuns.ownerId, idOf(actor)))).for("update");
    if (!run) throw new AppError(404, "NOT_FOUND", "This run does not exist any more.");
    // One more than needed: whether a call was stopped as a loop is written in the step after it.
    const steps = await tx.select().from(traceSpans).where(and(eq(traceSpans.runId, runId), lte(traceSpans.stepIndex, input.step + 1))).orderBy(asc(traceSpans.stepIndex));
    const point = forkPoint(steps, input.step, run.configSnapshot.orchestrationMode);
    if (!point.ok) throw new AppError(409, "NO_BRANCH", point.why);

    const kept = steps.slice(0, input.step + 1);
    const at = kept.at(-1)!;
    const edits: ForkEdit[] = [];
    const config: WorkflowConfig = { ...run.configSnapshot, asOf: run.configSnapshot.asOf ?? run.createdAt.toISOString() };
    for (const key of ["executorPrompt", "verifierPrompt", "modelId", "maxSteps"] as const) {
      const value = input[key];
      if (value === undefined || value === config[key]) continue;
      Object.assign(config, { [key]: value });
      edits.push(key);
    }
    if (edits.includes("executorPrompt") || edits.includes("verifierPrompt")) config.promptVersion = `${config.promptVersion.replace(/ edited$/, "")} edited`;
    const turns = kept.filter((s) => s.modelId).length;
    if (turns >= config.maxSteps) throw wrong("maxSteps", `${turns} model turns are used up to here. Set the limit to at least ${turns + 1}.`);

    const changed = input.output && edited(at, input.output);
    if (changed) edits.push("output");
    const messages = changed?.messages ?? at.messagesCheckpoint;
    const last = messages.at(-1);
    // The hold comes back as it was, and waits for an answer of its own.
    const pending: PendingToolCall | null = point.next === "DECIDE" && last?.role === "assistant" && last.toolCall ? { ...last.toolCall, risk: "HIGH", step: at.stepIndex } : null;
    const move = nextMove(config, messages).do;
    if (move === "FAIL" || move === "FINISH" || move === "STOP_LOOP" || (point.next === "DECIDE" && !pending)) throw new AppError(409, "NO_BRANCH", "Nothing can follow after this step.");

    await copySandbox(tx, { from: run.sandboxId, to: sandboxId, ownerId: idOf(actor), sessionKey: sessionOf(actor) });
    await rewindSandbox(tx, { from: run.sandboxId, to: sandboxId, runId, step: input.step });
    const sum = (key: "tokensIn" | "tokensOut" | "costUsd" | "durationMs", of = kept) => of.reduce((n, s) => n + s[key], 0);
    await tx.insert(agentRuns).values({
      id, ownerId: run.ownerId, sessionKey: sessionOf(actor), workflowId: run.workflowId, sandboxId, parentRunId: run.id, forkedFromStep: input.step, forkEdits: edits, triggerSource: "PLAYGROUND", goalPrompt: run.goalPrompt, injection: run.injection,
      status: pending ? "AWAITING_APPROVAL" : "RUNNING", pendingToolCall: pending, configSnapshot: config, messagesSnapshot: messages,
      totalSteps: turns, totalTokens: sum("tokensIn") + sum("tokensOut"), totalCostUsd: Math.round(sum("costUsd") * 1e6) / 1e6, totalDurationMs: sum("durationMs", kept.filter((s) => s.agentRole !== "HUMAN_APPROVAL")),
    });
    await tx.insert(traceSpans).values(kept.map(({ id: _, ...s }) => ({ ...s, runId: id, ...(changed && s.stepIndex === at.stepIndex && { outputPayload: changed.output, messagesCheckpoint: messages, status: "error" in changed.output ? "ERROR" as const : "SUCCESS" as const }) })));
    // The history up to here belongs to the branch as well: it shows what changed, and a branch of the branch needs it.
    await tx.execute(sql`
      insert into traceeval.sandbox_changes (sandbox_id, run_id, step_index, entity, entity_id, before, after, created_at)
      select ${sandboxId}::uuid, ${id}::uuid, step_index, entity, entity_id, before, after, created_at from traceeval.sandbox_changes where run_id = ${runId} and step_index <= ${input.step} order by id`);
  });
  return id;
}

type Span = typeof traceSpans.$inferSelect;
/** The step with something else in it, and the conversation as if it had been so. Null when nothing is different. */
function edited(step: Span, output: Record<string, unknown>): { output: Record<string, unknown>; messages: Message[] } | null {
  const before = step.messagesCheckpoint;
  const last = before.at(-1);
  if (JSON.stringify(output).length > 60_000) throw wrong("output", "This is too long. Use at most 60,000 characters.");
  if (step.agentRole === "MCP_TOOL" && last?.role === "tool") return same(output, step.outputPayload) ? null : { output, messages: [...before.slice(0, -1), { ...last, content: output }] };
  if (step.agentRole === "PLANNER" && last?.role === "assistant" && step.status === "SUCCESS") {
    const plan = output.plan;
    if (!Array.isArray(plan) || plan.length === 0 || plan.length > 20 || !plan.every((line) => typeof line === "string" && line.trim())) throw wrong("output", "A plan is a list of 1 to 20 steps.");
    return same({ plan }, step.outputPayload) ? null : { output: { plan }, messages: [...before.slice(0, -1), { ...last, content: plan.map((line, i) => `${i + 1}. ${line}`).join("\n") }] };
  }
  throw wrong("output", "Only the result of a tool and the plan can be changed.");
}
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
