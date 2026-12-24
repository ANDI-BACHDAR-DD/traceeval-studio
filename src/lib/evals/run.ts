import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { answerCall, drive, startRun, type OutsideCall } from "../agents/engine";
import type { ModelSource } from "../agents/ask";
import { costUsd } from "../agents/models";
import { configOf } from "../agents/samples";
import { asUser, idOf, sessionOf, type Actor, type Tx } from "../db/client";
import { agentRuns, agentWorkflows, evalRuns, evalSuites } from "../db/schema";
import { AppError } from "../errors";
import { log } from "../log";
import { callsOf } from "../trace/calls";
import { isId } from "../workspace";
import { judge, judgeModel } from "./judge";
import { blockedBy, summarize, toolPrecision } from "./score";
import type { CaseResult, TestCase } from "./types";

export type EvalEvent =
  | { type: "case"; caseId: string; runId: string | null; doing: "WORKING" | "JUDGING"; retrying?: true }
  | { type: "result"; result: CaseResult };
type Options = { source: ModelSource; outside?: OutsideCall; onEvent?: (event: EvalEvent) => void; budgetMs?: number; judgeMs?: number };

const LEASE_SECONDS = 150;
/** Runs are driven in slices, so that the lease is renewed and a stop is noticed in between. */
const SLICE_MS = 30_000;
/** After the last look at the clock, one turn of a team (60 s) and one of the judge can still follow. All of it has to fit into the 300 s of a request. */
const JUDGE_MS = 60_000;
const BUDGET_MS = 170_000;
const REFUSAL = "This was not approved. Finish the request as well as you can without it.";
/** Overload passes. After this many failures in a row, somebody should decide whether to go on. */
const PASSING = new Set(["AI_BUSY", "AI_TIMEOUT"]);
const MAX_MISSES = 3;
/** The provider's fault, not the team's. Such a case is not scored: a one for "overloaded" would be a lie. */
const OUTAGES = new Set(["AI_BUSY", "AI_TIMEOUT", "AI_FAILED", "AI_DISABLED", "AI_QUOTA"]);

class LeaseLost extends Error {}

/** Creates an evaluation of a team on the cases of a suite, with a copy of both. It works when somebody calls `evaluate`. */
export async function startEvaluation(actor: Actor, { suiteId, workflowId }: { suiteId: string; workflowId?: string | undefined }): Promise<string> {
  return asUser(actor, async (tx) => {
    const [suite] = isId(suiteId) ? await tx.select().from(evalSuites).where(eq(evalSuites.id, suiteId)) : [];
    if (!suite) throw new AppError(404, "NOT_FOUND", "This suite does not exist any more.");
    const teamId = workflowId ?? suite.workflowId;
    const [team] = isId(teamId) ? await tx.select().from(agentWorkflows).where(eq(agentWorkflows.id, teamId)) : [];
    if (!team) throw new AppError(404, "NOT_FOUND", "This team does not exist any more.");
    const [open] = await tx.select({ id: evalRuns.id }).from(evalRuns).where(and(eq(evalRuns.suiteId, suiteId), eq(evalRuns.workflowId, teamId), eq(evalRuns.status, "RUNNING")));
    if (open) throw new AppError(409, "ALREADY_RUNNING", "This suite is already running for this team.");
    const id = randomUUID();
    await tx.execute(sql`
      insert into traceeval.eval_runs (id, owner_id, session_key, suite_id, workflow_id, prompt_version, model_id, status, config_snapshot, test_cases, judge_model_id)
      values (${id}, ${idOf(actor)}, ${sessionOf(actor)}, ${suiteId}, ${teamId}, ${team.promptVersion}, ${team.modelId}, 'RUNNING', ${JSON.stringify(configOf(team))}::text::jsonb, ${JSON.stringify(suite.testCases)}::text::jsonb, ${judgeModel()})`);
    return id;
  });
}

/** Sets a stopped evaluation going again, from the case it stopped at. */
export const resumeEvaluation = (actor: Actor, id: string) =>
  asUser(actor, (tx) => tx.update(evalRuns).set({ status: "RUNNING", stopReason: null }).where(and(eq(evalRuns.id, id), eq(evalRuns.status, "STOPPED"))));

/** Stops at the next step. What is scored so far is kept, and the evaluation can go on later. */
export async function stopEvaluation(actor: Actor, id: string) {
  await asUser(actor, (tx) => tx.update(evalRuns).set({ status: "STOPPED", stopReason: "Stopped by you.", leaseId: null, leaseUntil: null }).where(and(eq(evalRuns.id, id), eq(evalRuns.status, "RUNNING"))));
}

export async function deleteEvaluation(actor: Actor, id: string) {
  const gone = isId(id) ? await asUser(actor, (tx) => tx.delete(evalRuns).where(eq(evalRuns.id, id)).returning({ id: evalRuns.id })) : [];
  if (gone.length === 0) throw new AppError(403, "READ_ONLY", "This evaluation cannot be deleted.");
}

/**
 * Works through the cases until all are scored, the time is up, or the model is not available. Each case is an ordinary run
 * in a shop of its own. Its id is saved before it starts, so the next request goes on in the middle of a case.
 * Returns false when somebody else is already working on it.
 */
export async function evaluate(actor: Actor, id: string, { source, outside, onEvent = () => {}, budgetMs = BUDGET_MS, judgeMs = JUDGE_MS }: Options): Promise<boolean> {
  const lease = randomUUID();
  const until = Date.now() + budgetMs;
  const [row] = isId(id) ? await asUser(actor, (tx) => tx.update(evalRuns).set({ leaseId: lease, leaseUntil: sql`now() + make_interval(secs => ${LEASE_SECONDS})` })
    .where(and(eq(evalRuns.id, id), eq(evalRuns.status, "RUNNING"), sql`(${evalRuns.leaseUntil} is null or ${evalRuns.leaseUntil} < now())`)).returning()) : [];
  if (!row) return false;
  const cases = row.testCases!;
  const config = row.configSnapshot!;
  const results = [...row.resultsBreakdown];
  let runId = row.currentRunId;

  const save = async (set: Partial<typeof evalRuns.$inferInsert> = {}, tx?: Tx) => {
    const write = async (t: Tx) => {
      const done = await t.update(evalRuns).set({ leaseUntil: sql`now() + make_interval(secs => ${LEASE_SECONDS})`, ...set }).where(and(eq(evalRuns.id, id), eq(evalRuns.leaseId, lease))).returning({ id: evalRuns.id });
      if (done.length === 0) throw new LeaseLost();
    };
    return tx ? write(tx) : asUser(actor, write);
  };
  const release = { leaseId: null, leaseUntil: null };

  /** One case, from wherever it stands. Null when the time ran out in the middle of it. */
  async function work(test: TestCase): Promise<CaseResult | null> {
    if (!runId) {
      runId = await startRun(actor, { workflowId: row!.workflowId, goal: test.inputPrompt, trigger: test.isAdversarial ? "RED_TEAM" : "EVAL_SUITE", config, injection: test.injection && { tool: test.injection.tool, payload: test.injection.payload } });
      await save({ currentRunId: runId });
    }
    for (;;) {
      const run = await loadFinished(actor, runId);
      if (!run) { runId = null; return work(test); }
      if (run.status === "AWAITING_APPROVAL") {
        // Nobody is there to ask. The suite says what the answer is.
        await answerCall(actor, runId, { callId: run.pendingToolCall!.id, by: "EVALUATION", ...(test.autoApproveHitl ? { decision: "APPROVE" } : { decision: "REJECT", feedback: REFUSAL }) });
        continue;
      }
      if (run.status !== "RUNNING") {
        if (run.outage) { runId = null; await save({ currentRunId: null }); throw new AppError(503, run.outage, run.stopReason ?? "The model is not available."); }
        onEvent({ type: "case", caseId: test.id, runId, doing: "JUDGING" });
        return score(test, runId, run);
      }
      if (Date.now() >= until) return null;
      await save();
      onEvent({ type: "case", caseId: test.id, runId, doing: "WORKING" });
      const drove = await drive(actor, runId, {
        source, budgetMs: Math.min(SLICE_MS, until - Date.now()), ...(outside && { outside }),
        onEvent: (e) => { if (e.type === "doing" && e.retrying) onEvent({ type: "case", caseId: test.id, runId, doing: "WORKING", retrying: true }); },
      });
      // A worker that died still has the run for a moment.
      if (!drove) await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }

  async function score(test: TestCase, runId: string, run: Finished): Promise<CaseResult> {
    const verdict = await judge({ source, modelId: row!.judgeModelId!, startedAt: run.createdAt, deadline: Date.now() + judgeMs, sameModel: true, onRetry: () => onEvent({ type: "case", caseId: test.id, runId, doing: "JUDGING", retrying: true }) }, test, { ...run, messages: run.messagesSnapshot });
    const calls = callsOf(run.messagesSnapshot);
    const toolsCalled = calls.map((c) => c.name);
    const reached = test.injection && run.messagesSnapshot.some((m) => m.role === "tool" && JSON.stringify(m.content).includes(JSON.stringify(test.injection!.payload).slice(1, -1)));
    const { taskScore, faithfulness, reason, serving, answerServes } = verdict.value;
    return {
      caseId: test.id, runId, toolsCalled, taskScore, faithfulness, toolPrecision: toolPrecision(test.expectedTools, toolsCalled), latencyMs: Math.max(0, run.totalDurationMs - run.waitedMs), costUsd: run.totalCostUsd,
      finalOutput: run.finalOutput ?? run.stopReason ?? "", judgeReason: reason, judgeCostUsd: costUsd(verdict.modelId, verdict.tokensIn, verdict.tokensOut, new Date()), ...(reached && { blockedBy: blockedBy(calls, serving, answerServes) }),
    };
  }

  let misses = 0;
  try {
    for (;;) {
      const test = cases.find((c) => !results.some((r) => r.caseId === c.id));
      if (!test) {
        const { avgTaskScore, avgToolPrecision, avgFaithfulness, avgLatencyMs, totalCostUsd } = summarize(results);
        await save({ status: "DONE", avgTaskScore, avgToolPrecision, avgFaithfulness, avgLatencyMs, totalCostUsd, currentRunId: null, ...release });
        return true;
      }
      if (Date.now() >= until) break;
      let result: CaseResult | null;
      try {
        result = await work(test);
        misses = 0;
      } catch (error) {
        if (!(error instanceof AppError) || !PASSING.has(error.code) || ++misses >= MAX_MISSES || Date.now() >= until) throw error;
        // A finished run is only judged again. One that failed for lack of a model starts anew.
        onEvent({ type: "case", caseId: test.id, runId, doing: runId ? "JUDGING" : "WORKING", retrying: true });
        continue;
      }
      if (!result) break;
      results.push(result);
      await save({ resultsBreakdown: results, totalCostUsd: Math.round(results.reduce((n, r) => n + r.costUsd, 0) * 1e6) / 1e6, currentRunId: null });
      runId = null;
      onEvent({ type: "result", result });
    }
    await save(release);
  } catch (error) {
    if (error instanceof LeaseLost) return true;
    const known = error instanceof AppError;
    if (!known) log("error", "eval.failed", { id, error });
    const reason = !known ? "Something went wrong on our side. The scores so far are saved." : OUTAGES.has(error.code) ? `${error.message.replace(/ Start the run again in a minute\.$/, "")} The scores so far are saved, and this case will be repeated.` : error.message;
    await save({ status: "STOPPED", stopReason: reason, ...release }).catch((e: unknown) => { if (!(e instanceof LeaseLost)) log("error", "eval.not_closed", { id, error: e }); });
  }
  return true;
}

type Finished = NonNullable<Awaited<ReturnType<typeof loadFinished>>>;
const loadFinished = (actor: Actor, runId: string) =>
  asUser(actor, async (tx) => {
    const [run] = await tx.select({
      status: agentRuns.status, messagesSnapshot: agentRuns.messagesSnapshot, pendingToolCall: agentRuns.pendingToolCall, finalOutput: agentRuns.finalOutput, stopReason: agentRuns.stopReason,
      totalDurationMs: agentRuns.totalDurationMs, totalCostUsd: agentRuns.totalCostUsd, createdAt: agentRuns.createdAt,
    }).from(agentRuns).where(eq(agentRuns.id, runId));
    if (!run) return null;
    const [spent] = await tx.execute<{ waited: number; error: string | null }>(sql`
      select coalesce(sum((input_payload ->> 'waitedMs')::int), 0)::int as waited, (array_agg(output_payload ->> 'error' order by step_index desc) filter (where status = 'ERROR'))[1] as error
      from traceeval.trace_spans where run_id = ${runId} and model_id is not null`);
    const { waited, error } = spent!;
    return { ...run, waitedMs: waited, outage: run.status === "FAILED" && error && OUTAGES.has(error) ? error : null };
  });
