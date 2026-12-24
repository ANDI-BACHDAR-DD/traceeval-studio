import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import { asUser, type Actor } from "./db/client";
import { agentRuns, agentWorkflows, evalRuns, evalSuites, mcpTools, sandboxChanges, sandboxCustomers, sandboxes, sandboxIssues, sandboxMessages, sandboxOrders, sandboxPullRequests, traceSpans } from "./db/schema";

const isId = (id: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);

// Everything here runs as the member role: a missing filter shows less, never someone else's rows.
// Lists leave out the large columns: checkpoints and conversations can be hundreds of kilobytes.
const runColumns = {
  id: agentRuns.id, workflowId: agentRuns.workflowId, workflow: agentWorkflows.name, goal: agentRuns.goalPrompt, status: agentRuns.status, pending: agentRuns.pendingToolCall, promptVersion: sql<string>`${agentRuns.configSnapshot} ->> 'promptVersion'`,
  steps: agentRuns.totalSteps, tokens: agentRuns.totalTokens, costUsd: agentRuns.totalCostUsd, durationMs: agentRuns.totalDurationMs, isSample: agentRuns.isSample, createdAt: agentRuns.createdAt,
};
const stepColumns = { runId: traceSpans.runId, stepIndex: traceSpans.stepIndex, parentStep: traceSpans.parentStep, agentRole: traceSpans.agentRole, spanType: traceSpans.spanType, toolName: traceSpans.toolName, status: traceSpans.status, durationMs: traceSpans.durationMs };

export const listRuns = (actor: Actor, { workflowId, limit = 50 }: { workflowId?: string; limit?: number } = {}) =>
  asUser(actor, async (tx) => {
    const runs = await tx.select(runColumns).from(agentRuns).innerJoin(agentWorkflows, eq(agentWorkflows.id, agentRuns.workflowId))
      .where(workflowId ? eq(agentRuns.workflowId, workflowId) : undefined).orderBy(desc(agentRuns.createdAt)).limit(limit);
    const steps = runs.length ? await tx.select(stepColumns).from(traceSpans).where(inArray(traceSpans.runId, runs.map((r) => r.id))).orderBy(asc(traceSpans.stepIndex)) : [];
    return runs.map((run) => ({ ...run, trace: steps.filter((s) => s.runId === run.id) }));
  });
export type RunSummary = Awaited<ReturnType<typeof listRuns>>[number];

export const loadRun = (actor: Actor, id: string) =>
  !isId(id) ? Promise.resolve(null) : asUser(actor, async (tx) => {
    const [run] = await tx.select({ ...runColumns, config: agentRuns.configSnapshot, finalOutput: agentRuns.finalOutput, stopReason: agentRuns.stopReason, parentRunId: agentRuns.parentRunId }).from(agentRuns)
      .innerJoin(agentWorkflows, eq(agentWorkflows.id, agentRuns.workflowId)).where(eq(agentRuns.id, id));
    if (!run) return null;
    const steps = await tx.select().from(traceSpans).where(eq(traceSpans.runId, id)).orderBy(asc(traceSpans.stepIndex));
    const changes = await tx.select().from(sandboxChanges).where(eq(sandboxChanges.runId, id)).orderBy(asc(sandboxChanges.id));
    return { ...run, trace: steps, changes };
  });

export const listWorkflows = (actor: Actor) => asUser(actor, (tx) => tx.select().from(agentWorkflows).orderBy(asc(agentWorkflows.createdAt), asc(sql`case ${agentWorkflows.slug} when 'refund-resolution' then 0 when 'pr-security-triage' then 1 else 2 end`)));
export const loadWorkflow = (actor: Actor, id: string) => (!isId(id) ? Promise.resolve(null) : asUser(actor, async (tx) => (await tx.select().from(agentWorkflows).where(eq(agentWorkflows.id, id)))[0] ?? null));
export const listTools = (actor: Actor) => asUser(actor, (tx) => tx.select().from(mcpTools).orderBy(desc(mcpTools.isBuiltin), desc(mcpTools.serverName), sql`array_position(array['LOW', 'MEDIUM', 'HIGH'], ${mcpTools.riskLevel})`, asc(mcpTools.toolName)));

/** The shop as the runs left it. */
export const loadSandbox = (actor: Actor) =>
  asUser(actor, async (tx) => {
    const [sandbox] = await tx.select().from(sandboxes).orderBy(asc(sandboxes.createdAt)).limit(1);
    if (!sandbox) return null;
    return {
      customers: await tx.select().from(sandboxCustomers).where(eq(sandboxCustomers.sandboxId, sandbox.id)).orderBy(asc(sandboxCustomers.id)),
      orders: await tx.select().from(sandboxOrders).where(eq(sandboxOrders.sandboxId, sandbox.id)).orderBy(desc(sandboxOrders.id)),
      issues: await tx.select().from(sandboxIssues).where(eq(sandboxIssues.sandboxId, sandbox.id)).orderBy(desc(sandboxIssues.number)),
      pullRequests: await tx.select().from(sandboxPullRequests).where(eq(sandboxPullRequests.sandboxId, sandbox.id)).orderBy(desc(sandboxPullRequests.number)),
      messages: await tx.select().from(sandboxMessages).where(eq(sandboxMessages.sandboxId, sandbox.id)).orderBy(desc(sandboxMessages.createdAt)),
    };
  });
export type Sandbox = NonNullable<Awaited<ReturnType<typeof loadSandbox>>>;

export const listSuites = (actor: Actor) =>
  asUser(actor, async (tx) => {
    const suites = await tx.select({ id: evalSuites.id, kind: evalSuites.kind, name: evalSuites.name, description: evalSuites.description, cases: evalSuites.testCases, workflowId: evalSuites.workflowId, workflow: agentWorkflows.name, isSample: evalSuites.isSample })
      .from(evalSuites).innerJoin(agentWorkflows, eq(agentWorkflows.id, evalSuites.workflowId)).orderBy(asc(evalSuites.createdAt), asc(evalSuites.name));
    const runs = await tx.select().from(evalRuns).orderBy(asc(evalRuns.createdAt));
    return suites.map((suite) => ({ ...suite, runs: runs.filter((r) => r.suiteId === suite.id) }));
  });
export const loadSuite = async (actor: Actor, id: string) => (isId(id) ? ((await listSuites(actor)).find((s) => s.id === id) ?? null) : null);
export type Suite = Awaited<ReturnType<typeof listSuites>>[number];
