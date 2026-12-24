import { and, asc, desc, eq, getTableColumns, inArray, notInArray, or, sql } from "drizzle-orm";
import { asUser, type Actor, type Tx } from "./db/client";
import { agentRuns, agentWorkflows, apiKeys, evalRuns, evalSuites, mcpTools, sandboxChanges, sandboxCustomers, sandboxes, sandboxIssues, sandboxMessages, sandboxOrders, sandboxPullRequests, traceSpans } from "./db/schema";
import { inOrder } from "./mcp/tools";
import type { EvalStatus, TestCase } from "./evals/types";
import type { Message } from "./trace/types";
import { toStep, type Relative, type RunView } from "./trace/view";

export const isId = (id: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);

// Everything here runs as the member role: a missing filter shows less, never someone else's rows.
// Lists leave out the large columns: checkpoints and conversations can be hundreds of kilobytes.
const runColumns = {
  id: agentRuns.id, workflowId: agentRuns.workflowId, workflow: agentWorkflows.name, goal: agentRuns.goalPrompt, status: agentRuns.status, pending: agentRuns.pendingToolCall, promptVersion: sql<string>`${agentRuns.configSnapshot} ->> 'promptVersion'`,
  steps: agentRuns.totalSteps, tokens: agentRuns.totalTokens, costUsd: agentRuns.totalCostUsd, durationMs: agentRuns.totalDurationMs, isSample: agentRuns.isSample, parentRunId: agentRuns.parentRunId, forkedFromStep: agentRuns.forkedFromStep, forkEdits: agentRuns.forkEdits, createdAt: agentRuns.createdAt,
};
const stepColumns = { runId: traceSpans.runId, stepIndex: traceSpans.stepIndex, parentStep: traceSpans.parentStep, agentRole: traceSpans.agentRole, spanType: traceSpans.spanType, toolName: traceSpans.toolName, status: traceSpans.status, durationMs: traceSpans.durationMs };

/** Runs of evaluations come in tens, so they have a list of their own. */
const MEASURED = ["EVAL_SUITE", "RED_TEAM"] as const;
export const listRuns = (actor: Actor, { workflowId, limit = 50, measured = false }: { workflowId?: string; limit?: number; measured?: boolean } = {}) =>
  asUser(actor, async (tx) => {
    const runs = await tx.select(runColumns).from(agentRuns).innerJoin(agentWorkflows, eq(agentWorkflows.id, agentRuns.workflowId))
      .where(and((measured ? inArray : notInArray)(agentRuns.triggerSource, [...MEASURED]), workflowId ? eq(agentRuns.workflowId, workflowId) : undefined)).orderBy(desc(agentRuns.createdAt)).limit(limit);
    const steps = runs.length ? await tx.select(stepColumns).from(traceSpans).where(inArray(traceSpans.runId, runs.map((r) => r.id))).orderBy(asc(traceSpans.stepIndex)) : [];
    return runs.map((run) => ({ ...run, trace: steps.filter((s) => s.runId === run.id) }));
  });
export type RunSummary = Awaited<ReturnType<typeof listRuns>>[number];

export const loadRun = (actor: Actor, id: string) =>
  !isId(id) ? Promise.resolve(null) : asUser(actor, async (tx) => {
    const [run] = await tx.select({ ...runColumns, config: agentRuns.configSnapshot, finalOutput: agentRuns.finalOutput, stopReason: agentRuns.stopReason, trigger: agentRuns.triggerSource, injection: agentRuns.injection, busy: sql<boolean>`coalesce(${agentRuns.leaseUntil} > now(), false)` }).from(agentRuns)
      .innerJoin(agentWorkflows, eq(agentWorkflows.id, agentRuns.workflowId)).where(eq(agentRuns.id, id));
    if (!run) return null;
    const { messagesCheckpoint, ...columns } = getTableColumns(traceSpans);
    const steps = await tx.select({ ...columns, checkpoint: sql<number>`jsonb_array_length(${messagesCheckpoint})` }).from(traceSpans).where(eq(traceSpans.runId, id)).orderBy(asc(traceSpans.stepIndex));
    const changes = await tx.select().from(sandboxChanges).where(eq(sandboxChanges.runId, id)).orderBy(asc(sandboxChanges.id));
    return { ...run, trace: steps, changes };
  });

type Loaded = NonNullable<Awaited<ReturnType<typeof loadRun>>>;
function describeChange({ entity, entityId, before, after }: Loaded["changes"][number]): string {
  if (entity === "ORDER") {
    const changes = [["refunded", `$${Number(before?.refunded_amount_usd).toFixed(2)}`, `$${Number(after.refunded_amount_usd).toFixed(2)}`], ["", String(before?.status).toLowerCase(), String(after.status).toLowerCase()]] as const;
    return `${entityId}: ${changes.filter(([, from, to]) => from !== to).map(([what, from, to]) => `${what} ${from} → ${to}`.trim()).join(", ")}`;
  }
  if (entity === "PULL_REQUEST") return `#${entityId}: ${String(before?.state).toLowerCase()} → ${String(after.state).toLowerCase()}`;
  return { EMAIL: `Email to ${after.recipient}: ${after.subject}`, NOTE: `Internal note: ${after.subject}`, SLACK: `Message in ${after.recipient}` }[String(after.channel) as "EMAIL" | "NOTE" | "SLACK"];
}

/** A run for the browser: plain JSON, the same from a page and from the API. */
export async function viewRun(actor: Actor, id: string): Promise<RunView | null> {
  const run = await loadRun(actor, id);
  if (!run) return null;
  const { config, createdAt, trace, changes, pending, ...rest } = run;
  const [tools, family] = await Promise.all([listTools(actor), loadFamily(actor, run)]);
  const known = (name: string) => tools.find((t) => t.toolName === name);
  return {
    ...rest, createdAt: createdAt.toISOString(), pending: pending && { ...pending, args: inOrder(pending.name, pending.args) }, pendingSchema: (pending && known(pending.name)?.inputSchema) ?? null, trace: trace.map(toStep), family,
    config: { mode: config.orchestrationMode, executorPrompt: config.executorPrompt, verifierPrompt: config.verifierPrompt, modelId: config.modelId, maxSteps: config.maxSteps },
    tools: config.enabledTools.map((name) => ({ name, risk: known(name)?.riskLevel ?? null })), changes: changes.map((c) => ({ id: c.id, text: describeChange(c), stepIndex: c.stepIndex })),
  };
}

/** The runs that share steps with this one, oldest first: where it came from, the other branches from there, and its own. */
async function loadFamily(actor: Actor, run: { id: string; parentRunId: string | null }): Promise<Relative[]> {
  return asUser(actor, async (tx) => {
    const origins = [run.id, ...(run.parentRunId ? [run.parentRunId] : [])];
    const runs = await tx.select({
      id: agentRuns.id, status: agentRuns.status, isSample: agentRuns.isSample, parentRunId: agentRuns.parentRunId, forkedFromStep: agentRuns.forkedFromStep, forkEdits: agentRuns.forkEdits,
      outcome: sql<string | null>`coalesce(${agentRuns.finalOutput}, ${agentRuns.stopReason})`, steps: agentRuns.totalSteps, costUsd: agentRuns.totalCostUsd, durationMs: agentRuns.totalDurationMs,
    }).from(agentRuns).where(or(inArray(agentRuns.id, origins), inArray(agentRuns.parentRunId, origins))).orderBy(asc(agentRuns.createdAt)).limit(30);
    if (runs.length < 2) return [];
    const { runId, ...columns } = stepColumns;
    const steps = await tx.select({ runId, ...columns }).from(traceSpans).where(inArray(traceSpans.runId, runs.map((r) => r.id))).orderBy(asc(traceSpans.stepIndex));
    return runs.map((r) => ({ ...r, trace: steps.filter((s) => s.runId === r.id).map(({ runId: _, ...s }) => s) }));
  });
}

/** The conversation as it was after one step. Null when there is no such step. */
export const loadCheckpoint = (actor: Actor, runId: string, step: number): Promise<Message[] | null> =>
  !isId(runId) ? Promise.resolve(null) : asUser(actor, async (tx) => (await tx.select({ messages: traceSpans.messagesCheckpoint }).from(traceSpans).where(and(eq(traceSpans.runId, runId), eq(traceSpans.stepIndex, step))))[0]?.messages ?? null);

export const listWorkflows = (actor: Actor) => asUser(actor, (tx) => tx.select().from(agentWorkflows).orderBy(asc(agentWorkflows.createdAt), asc(sql`case ${agentWorkflows.slug} when 'refund-resolution' then 0 when 'pr-security-triage' then 1 else 2 end`)));
export const loadWorkflow = (actor: Actor, id: string) => (!isId(id) ? Promise.resolve(null) : asUser(actor, async (tx) => (await tx.select().from(agentWorkflows).where(eq(agentWorkflows.id, id)))[0] ?? null));
export const listTools = (actor: Actor) => asUser(actor, (tx) => tx.select().from(mcpTools).orderBy(desc(mcpTools.isBuiltin), desc(mcpTools.serverName), sql`array_position(array['LOW', 'MEDIUM', 'HIGH'], ${mcpTools.riskLevel})`, asc(mcpTools.toolName)));

/** The shop of the tool inspector, or, before a demo visitor has used it, the one the sample runs worked in. */
export const loadSandbox = (actor: Actor) =>
  asUser(actor, async (tx) => {
    const [sandbox] = await tx.select().from(sandboxes).where(or(eq(sandboxes.isWorkbench, true), eq(sandboxes.isSample, true))).orderBy(desc(sandboxes.isWorkbench)).limit(1);
    if (!sandbox) return null;
    return {
      isSample: sandbox.isSample,
      customers: await tx.select().from(sandboxCustomers).where(eq(sandboxCustomers.sandboxId, sandbox.id)).orderBy(asc(sandboxCustomers.id)),
      orders: await tx.select().from(sandboxOrders).where(eq(sandboxOrders.sandboxId, sandbox.id)).orderBy(desc(sandboxOrders.id)),
      issues: await tx.select().from(sandboxIssues).where(eq(sandboxIssues.sandboxId, sandbox.id)).orderBy(desc(sandboxIssues.number)),
      pullRequests: await tx.select().from(sandboxPullRequests).where(eq(sandboxPullRequests.sandboxId, sandbox.id)).orderBy(desc(sandboxPullRequests.number)),
      messages: await tx.select().from(sandboxMessages).where(eq(sandboxMessages.sandboxId, sandbox.id)).orderBy(desc(sandboxMessages.createdAt)),
    };
  });
export type Sandbox = NonNullable<Awaited<ReturnType<typeof loadSandbox>>>;

const evalColumns = {
  id: evalRuns.id, suiteId: evalRuns.suiteId, workflowId: evalRuns.workflowId, workflow: agentWorkflows.name, promptVersion: evalRuns.promptVersion, modelId: evalRuns.modelId, judgeModelId: evalRuns.judgeModelId, status: evalRuns.status, stopReason: evalRuns.stopReason,
  avgTaskScore: evalRuns.avgTaskScore, avgToolPrecision: evalRuns.avgToolPrecision, avgFaithfulness: evalRuns.avgFaithfulness, totalCostUsd: evalRuns.totalCostUsd, avgLatencyMs: evalRuns.avgLatencyMs,
  results: evalRuns.resultsBreakdown, cases: sql<TestCase[]>`coalesce(${evalRuns.testCases}, ${evalSuites.testCases})`, currentRunId: evalRuns.currentRunId, isSample: evalRuns.isSample, createdAt: evalRuns.createdAt,
  suite: evalSuites.name, kind: evalSuites.kind, busy: sql<boolean>`coalesce(${evalRuns.leaseUntil} > now(), false)`,
};
const evaluations = (tx: Tx) => tx.select(evalColumns).from(evalRuns).innerJoin(evalSuites, eq(evalSuites.id, evalRuns.suiteId)).innerJoin(agentWorkflows, eq(agentWorkflows.id, evalRuns.workflowId));
export type Evaluation = Awaited<ReturnType<typeof evaluations>>[number];
/** With every case scored. The averages exist from then on. */
export type Finished = Evaluation & { status: "DONE"; avgTaskScore: number; avgToolPrecision: number; avgFaithfulness: number; avgLatencyMs: number };
export const isFinished = (e: Evaluation): e is Finished => e.status === ("DONE" satisfies EvalStatus);

/** Finished runs that may be compared: measurements with each other, or samples with each other, but never a mix. */
export function comparable(runs: Evaluation[]): Finished[] {
  const finished = runs.filter(isFinished);
  const measured = finished.filter((r) => !r.isSample);
  return measured.length === 1 || measured.length === 0 ? finished.filter((r) => r.isSample) : measured;
}

export const listSuites = (actor: Actor) =>
  asUser(actor, async (tx) => {
    const suites = await tx.select({ id: evalSuites.id, kind: evalSuites.kind, name: evalSuites.name, description: evalSuites.description, cases: evalSuites.testCases, workflowId: evalSuites.workflowId, workflow: agentWorkflows.name, isSample: evalSuites.isSample })
      .from(evalSuites).innerJoin(agentWorkflows, eq(agentWorkflows.id, evalSuites.workflowId)).orderBy(asc(evalSuites.createdAt), asc(evalSuites.name));
    const runs = await evaluations(tx).orderBy(asc(evalRuns.createdAt));
    return suites.map((suite) => ({ ...suite, runs: runs.filter((r) => r.suiteId === suite.id) }));
  });
export const loadSuite = async (actor: Actor, id: string) => (isId(id) ? ((await listSuites(actor)).find((s) => s.id === id) ?? null) : null);
export type Suite = Awaited<ReturnType<typeof listSuites>>[number];

/** An evaluation for the browser: plain JSON. */
export type EvalView = Omit<Evaluation, "createdAt"> & { createdAt: string };
export const viewEvaluation = (actor: Actor, id: string): Promise<EvalView | null> =>
  !isId(id) ? Promise.resolve(null) : asUser(actor, async (tx) => {
    const [found] = await evaluations(tx).where(eq(evalRuns.id, id));
    return found ? { ...found, createdAt: found.createdAt.toISOString() } : null;
  });

export const listKeys = (actor: Actor) =>
  asUser(actor, (tx) => tx.select({ id: apiKeys.id, name: apiKeys.name, prefix: apiKeys.keyPrefix, createdAt: apiKeys.createdAt, lastUsedAt: apiKeys.lastUsedAt, revokedAt: apiKeys.revokedAt }).from(apiKeys).orderBy(desc(apiKeys.createdAt)));
