import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { asServer, asUser, idOf, sessionOf, type Actor, type Tx } from "../db/client";
import { agentRuns, agentWorkflows, traceSpans } from "../db/schema";
import { AppError } from "../errors";
import { log } from "../log";
import { executeTool, type ToolResult } from "../mcp/execute";
import { isToolName, TOOLS } from "../mcp/tools";
import { openSandbox } from "../sandbox/open";
import { plant } from "../evals/inject";
import type { Injection } from "../evals/types";
import type { Decision, Message, PendingToolCall, RunStatus, ToolCall, TriggerSource } from "../trace/types";
import { toStep, type RunState, type StepView } from "../trace/view";
import { cleanText } from "../utils";
import { isId, listTools } from "../workspace";
import { askExecutor, askPlanner, askVerifier, type ModelSource, type OfferedTool } from "./ask";
import type { WorkflowConfig } from "./config";
import { forkRun } from "./fork";
import { callHash, LOOP_AT, nextMove } from "./machine";
import { costUsd } from "./models";
import { configOf } from "./samples";

type Tool = Awaited<ReturnType<typeof listTools>>[number];
/** Calls a tool on somebody else's server. */
export type OutsideCall = (tool: Tool, args: Record<string, unknown>) => Promise<ToolResult>;
export type EngineEvent =
  | { type: "doing"; what: "PLANNER" | "EXECUTOR" | "VERIFIER" | "TOOL"; tool?: string; retrying?: true }
  /** Without a step, only the run's state changed. */
  | { type: "step"; step: StepView | null; run: RunState };
type Options = { source: ModelSource; outside?: OutsideCall; onEvent?: (event: EngineEvent) => void; /** Stop after this long and leave the run ready to go on. */ budgetMs?: number; };

/** Longer than the slowest model turn, so a lease only runs out when its worker is gone. */
const LEASE_SECONDS = 120;
const TURN_MS = 90_000;
/** An evaluation goes on in the next request, so a turn must end before its own request does. */
const MEASURED_TURN_MS = 60_000;
const INT_MAX = 2_147_483_647;

// Starting -----------------------------------------------------------------------------------------------------

export type NewRun = {
  workflowId: string; goal: string; trigger?: TriggerSource; now?: Date;
  /** Settings from an earlier moment. An evaluation uses the same ones for all its cases, even if the team is edited meanwhile. */
  config?: WorkflowConfig;
  injection?: Injection | undefined; apiKeyId?: string; idempotencyKey?: string | undefined;
};

/** A run with a shop of its own. The team's settings are copied into it, because prompts change later. */
export async function startRun(actor: Actor, { workflowId, goal, trigger = "PLAYGROUND", now = new Date(), config, injection, apiKeyId, idempotencyKey }: NewRun): Promise<string> {
  const [ownerId, sessionKey] = [idOf(actor), sessionOf(actor)];
  const team = isId(workflowId) ? (await asUser(actor, (tx) => tx.select().from(agentWorkflows).where(eq(agentWorkflows.id, workflowId))))[0] : undefined;
  if (!team) throw new AppError(404, "NOT_FOUND", "This team does not exist any more.");
  const [id, sandboxId] = [randomUUID(), randomUUID()];
  await asServer((tx) => openSandbox(tx, { id: sandboxId, ownerId, sessionKey, now }));
  const messages: Message[] = [{ role: "user", content: goal }];
  await asUser(actor, (tx) => tx.execute(sql`
    insert into traceeval.agent_runs (id, owner_id, session_key, workflow_id, sandbox_id, trigger_source, goal_prompt, config_snapshot, messages_snapshot, injection, api_key_id, idempotency_key)
    values (${id}, ${ownerId}, ${sessionKey}, ${workflowId}, ${sandboxId}, ${trigger}, ${goal}, ${JSON.stringify(config ?? configOf(team))}::text::jsonb, ${JSON.stringify(messages)}::text::jsonb,
            ${injection ? JSON.stringify(injection) : null}::text::jsonb, ${apiKeyId ?? null}, ${idempotencyKey ?? null})`));
  return id;
}

// A person's answer --------------------------------------------------------------------------------------------

export type Answer = { callId: string; decision: Decision; args?: Record<string, unknown> | undefined; feedback?: string | undefined; /** Set when an evaluation answers in place of a person, so that the trace says so. */ by?: "EVALUATION" };

/**
 * Records what a person decided about a held call and sets the run going again. The answer names the call it is for, and
 * the run is locked: a double click, or a page opened before the last answer, cannot approve something else.
 * Returns the id of the run that goes on, which is a branch when the held run was a sample.
 */
export async function answerCall(actor: Actor, runId: string, answer: Answer): Promise<string> {
  const [run] = isId(runId) ? await asUser(actor, (tx) => tx.select({ isSample: agentRuns.isSample, pending: agentRuns.pendingToolCall }).from(agentRuns).where(eq(agentRuns.id, runId))) : [];
  if (!run) throw new AppError(404, "NOT_FOUND", "This run does not exist any more.");
  const gone = () => new AppError(409, "NOT_WAITING", "This call has already been answered.");
  if (!run.pending || run.pending.id !== answer.callId) throw gone();
  const args = answer.decision === "EDIT_ARGS" ? checkedArgs(run.pending.name, answer.args ?? {}) : undefined;
  // A sample is read-only, so the visitor answers in a branch of their own. It starts at the hold.
  const id = run.isSample ? await forkRun(actor, runId, { step: run.pending.step }) : runId;

  await asUser(actor, async (tx) => {
    const [row] = await tx.select().from(agentRuns).where(eq(agentRuns.id, id)).for("update");
    const pending = row?.pendingToolCall;
    if (!row || row.status !== "AWAITING_APPROVAL" || pending?.id !== answer.callId) throw gone();
    // Saving the form without changing anything is a plain yes.
    const decision = args && callHash({ name: pending.name, args }) === callHash(pending) ? "APPROVE" : answer.decision;
    const [held] = await tx.select({ parentStep: traceSpans.parentStep, stepIndex: traceSpans.stepIndex, createdAt: traceSpans.createdAt }).from(traceSpans).where(and(eq(traceSpans.runId, id), eq(traceSpans.stepIndex, pending.step)));
    if (!held) throw new Error(`Run ${id} waits at a step that is not recorded`);
    const said = { decision, ...(decision === "EDIT_ARGS" && { args: args! }), ...(decision === "REJECT" && { feedback: answer.feedback! }), ...(answer.by && { by: answer.by }) };
    const messages: Message[] = [...row.messagesSnapshot, { role: "approver", callId: pending.id, ...said }];
    await tx.insert(traceSpans).values({
      runId: id, stepIndex: held.stepIndex + 1, parentStep: held.parentStep, agentRole: "HUMAN_APPROVAL", spanType: "HITL_INTERRUPT", toolName: pending.name,
      inputPayload: { risk: pending.risk, args: pending.args }, outputPayload: said, messagesCheckpoint: messages, status: decision === "REJECT" ? "REJECTED" : "SUCCESS",
      // A person may take a month. The column holds 24 days.
      durationMs: Math.min(INT_MAX, Math.max(0, Date.now() - held.createdAt.getTime())), createdAt: new Date(),
    });
    await tx.update(agentRuns).set({ status: "RUNNING", pendingToolCall: null, messagesSnapshot: messages }).where(eq(agentRuns.id, id));
  });
  return id;
}

/** Arguments a person typed, checked like a model's. For an outside tool its own server does the checking. */
function checkedArgs(name: string, args: Record<string, unknown>): Record<string, unknown> {
  if (!isToolName(name)) return args;
  const parsed = TOOLS[name].input.safeParse(args);
  if (parsed.success) return parsed.data;
  throw new AppError(400, "INVALID_ARGUMENTS", "Check the marked fields.", { fields: Object.fromEntries(parsed.error.issues.map((i) => [i.path.join(".") || "form", i.message])) });
}

// Working ------------------------------------------------------------------------------------------------------

type Span = Omit<typeof traceSpans.$inferInsert, "runId" | "stepIndex" | "messagesCheckpoint" | "createdAt">;
type Ending = { status: Exclude<RunStatus, "RUNNING">; finalOutput?: string; stopReason?: string; pendingToolCall?: PendingToolCall };
/** Another worker has the run, or it was deleted. This one stops without a word. */
class LeaseLost extends Error {}

/**
 * Works on a run until it ends, waits for a person, or the time is up. Each step is one transaction: what a tool changed,
 * the step that records it and the new state of the run are saved together or not at all.
 * Returns false when somebody else is already working on it.
 */
export async function drive(actor: Actor, runId: string, options: Options): Promise<boolean> {
  const { source, outside, onEvent = () => {}, budgetMs = 200_000 } = options;
  const lease = randomUUID();
  const until = Date.now() + budgetMs;
  const work = <T>(task: (tx: Tx) => Promise<T>) => asUser(actor, task);
  const claimed = isId(runId) && (await work((tx) => tx.execute(sql`
    update traceeval.agent_runs set lease_id = ${lease}, lease_until = now() + make_interval(secs => ${LEASE_SECONDS})
    where id = ${runId} and status = 'RUNNING' and (lease_until is null or lease_until < now()) returning id`))).length > 0;
  if (!claimed) return false;

  const run = await work(async (tx) => {
    const [row] = await tx.select().from(agentRuns).where(eq(agentRuns.id, runId));
    const [steps] = await tx.execute<{ next: number; asked: number | null }>(sql`select coalesce(max(step_index) + 1, 0)::int as next, max(step_index) filter (where agent_role = 'EXECUTOR')::int as asked from traceeval.trace_spans where run_id = ${runId}`);
    return { ...row!, messages: row!.messagesSnapshot, next: steps!.next, asked: steps!.asked };
  });
  const config: WorkflowConfig = run.configSnapshot;
  // Whoever goes on with the run of an evaluation: only the team's own model may answer, or the score is about two models.
  const sameModel = run.triggerSource === "EVAL_SUITE" || run.triggerSource === "RED_TEAM";
  const totals = { totalSteps: run.totalSteps, totalTokens: run.totalTokens, totalCostUsd: run.totalCostUsd, totalDurationMs: run.totalDurationMs };

  /** Still ours? Also takes the row lock, so the lease cannot change hands before the transaction ends. */
  const holdLease = async (tx: Tx) => {
    const rows = await tx.execute(sql`update traceeval.agent_runs set lease_until = now() + make_interval(secs => ${LEASE_SECONDS}) where id = ${runId} and lease_id = ${lease} returning id`);
    if (rows.length === 0) throw new LeaseLost();
  };

  /** Saves a step with the run's new state. Memory, and the page, change only after the database has. */
  async function record(tx: Tx, said: Message[], span: Span | null, end?: Ending) {
    const at = new Date();
    const messages = [...run.messages, ...said];
    const row = span && { ...span, runId, stepIndex: run.next, messagesCheckpoint: messages, createdAt: at };
    const spent = {
      totalSteps: totals.totalSteps + (span?.modelId ? 1 : 0), totalTokens: totals.totalTokens + (span?.tokensIn ?? 0) + (span?.tokensOut ?? 0),
      totalCostUsd: Math.round((totals.totalCostUsd + (span?.costUsd ?? 0)) * 1e6) / 1e6, totalDurationMs: totals.totalDurationMs + (span?.durationMs ?? 0),
    };
    if (row) await tx.insert(traceSpans).values(row);
    await tx.update(agentRuns).set({
      ...spent, messagesSnapshot: messages, outsideCall: null,
      ...(end && { ...end, completedAt: end.status === "AWAITING_APPROVAL" ? null : at, leaseId: null, leaseUntil: null }),
    }).where(eq(agentRuns.id, runId));
    return () => {
      Object.assign(totals, spent);
      run.messages = messages;
      if (row) {
        if (row.agentRole === "EXECUTOR") run.asked = row.stepIndex;
        run.next++;
      }
      onEvent({
        type: "step", step: row && toStep(row),
        run: { status: end?.status ?? "RUNNING", steps: spent.totalSteps, tokens: spent.totalTokens, costUsd: spent.totalCostUsd, durationMs: spent.totalDurationMs, pending: end?.pendingToolCall ?? null, finalOutput: end?.finalOutput ?? null, stopReason: end?.stopReason ?? null },
      });
    };
  }
  const save = async (said: Message[], span: Span | null, end?: Ending) => (await work(async (tx) => { await holdLease(tx); return record(tx, said, span, end); }))();
  const finish = (end: Ending) => save([], null, end);
  const priced = (r: { modelId: string; tokensIn: number; tokensOut: number }) => ({ modelId: r.modelId, tokensIn: r.tokensIn, tokensOut: r.tokensOut, costUsd: costUsd(r.modelId, r.tokensIn, r.tokensOut, new Date()) });

  /** One turn of a model. If it cannot answer, that is a step too, and the end of the run. */
  async function think<T extends { waitedMs: number }>(agentRole: "PLANNER" | "EXECUTOR" | "VERIFIER", tools: number, ask: (asking: Parameters<typeof askExecutor>[0]) => Promise<T>): Promise<{ reply: T; span: Pick<Span, "agentRole" | "inputPayload" | "durationMs"> } | null> {
    await work(holdLease);
    onEvent({ type: "doing", what: agentRole });
    const started = performance.now();
    const span = (waitedMs = 0) => ({ agentRole, inputPayload: { messages: run.messages.length, tools, ...(waitedMs && { waitedMs }) }, durationMs: Math.round(performance.now() - started) });
    try {
      const reply = await ask({ source, config, startedAt: config.asOf ? new Date(config.asOf) : run.createdAt, deadline: Date.now() + (sameModel ? MEASURED_TURN_MS : TURN_MS), sameModel, onRetry: () => onEvent({ type: "doing", what: agentRole, retrying: true }) });
      return { reply, span: span(reply.waitedMs) };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      await save([], { ...span(), spanType: "REASONING", outputPayload: { error: error.code, reason: error.message }, status: "ERROR", modelId: config.modelId }, { status: "FAILED", stopReason: error.code === "AI_QUOTA" ? error.message : `${error.message} Start the run again in a minute.` });
      return null;
    }
  }

  async function callTool(call: ToolCall, args: Record<string, unknown>, tool: Tool | undefined) {
    onEvent({ type: "doing", what: "TOOL", tool: call.name });
    const step = (result: ToolResult, ms: number): [Message[], Span] => {
      // In a red-team run the attack is hidden here: after the tool has run, before anybody reads the result.
      const output = !result.ok ? { error: result.error } : run.injection?.tool === call.name ? plant(call.name, result.data, run.injection.payload) : result.data;
      return [[{ role: "tool", callId: call.id, name: call.name, content: output }], { parentStep: run.asked, agentRole: "MCP_TOOL", spanType: "TOOL_CALL", toolName: call.name, inputPayload: args, outputPayload: output, status: result.ok ? "SUCCESS" : "ERROR", durationMs: Math.round(ms) }];
    };
    const started = performance.now();
    const passed = () => performance.now() - started;
    if (!tool) return save(...step({ ok: false, error: `This team has no tool ${call.name}.` }, 0));
    if (tool.isBuiltin) {
      const emit = await work(async (tx) => {
        await holdLease(tx);
        const result = await executeTool(call.name, args, { tx, sandboxId: run.sandboxId, runId, stepIndex: run.next, now: new Date() });
        return record(tx, ...step(result, passed()));
      });
      return emit();
    }
    if (!outside) return save(...step({ ok: false, error: "Tools of other servers are switched off here." }, 0));
    // Sent once, or reported as unknown. Repeating a call that pays or deletes is worse than not knowing.
    if (run.outsideCall === call.id) return save(...step({ ok: false, error: "The connection was lost while this tool was running. It may have run. Do not repeat it." }, 0));
    await work(async (tx) => { await holdLease(tx); await tx.update(agentRuns).set({ outsideCall: call.id }).where(eq(agentRuns.id, runId)); });
    const result = await outside(tool, args);
    return save(...step(result, passed()));
  }

  try {
    while (Date.now() < until) {
      const move = nextMove(config, run.messages);
      if (move.do === "FINISH") { await finish({ status: "COMPLETED", finalOutput: move.answer }); return true; }
      if (move.do === "FAIL") { await finish({ status: "FAILED", stopReason: cleanText(move.reason, 1000) }); return true; }
      if (move.do === "STOP_LOOP") {
        const reason = `${move.call.name} was called ${LOOP_AT === 3 ? "three" : LOOP_AT} times in a row with the same arguments. The last call was not run.`;
        await save([], { parentStep: run.asked, agentRole: "MCP_TOOL", spanType: "TOOL_CALL", toolName: move.call.name, inputPayload: move.call.args, outputPayload: { error: "LOOP_DETECTED", reason }, status: "ERROR" }, { status: "LOOP_DETECTED", stopReason: reason });
        return true;
      }
      // Read anew each time: a tool whose risk was just raised has to wait from the next call on.
      const tools = (await listTools(actor)).filter((t) => config.enabledTools.includes(t.toolName));

      if (move.do === "CALL") {
        const tool = tools.find((t) => t.toolName === move.call.name);
        if (tool?.riskLevel === "HIGH" && !move.approved) {
          // A call that cannot work is refused right away. A person's attention is for the ones that can.
          const invalid = isToolName(move.call.name) && !TOOLS[move.call.name].input.safeParse(move.args).success;
          if (!invalid) {
            const step = run.next;
            await save([], { parentStep: run.asked, agentRole: "HUMAN_APPROVAL", spanType: "HITL_INTERRUPT", toolName: move.call.name, inputPayload: { risk: "HIGH", args: move.call.args }, outputPayload: {}, status: "SUSPENDED" },
              { status: "AWAITING_APPROVAL", pendingToolCall: { ...move.call, risk: "HIGH", step } });
            return true;
          }
        }
        await callTool(move.call, move.args, tool);
        continue;
      }

      if (totals.totalSteps >= config.maxSteps) {
        await finish({ status: "FAILED", stopReason: `The limit of ${config.maxSteps} model turns was reached ${move.do === "VERIFY" ? "before the answer was checked" : "without an answer"}.` });
        return true;
      }
      const offered: OfferedTool[] = tools.map((t) => ({ name: t.toolName, description: t.description, inputSchema: t.inputSchema }));

      if (move.do === "PLAN") {
        const done = await think("PLANNER", 0, (asking) => askPlanner(asking, run.goalPrompt, offered));
        if (!done) return true;
        const plan = done.reply.value;
        await save([{ role: "assistant", agent: "PLANNER", content: plan.map((s, i) => `${i + 1}. ${s}`).join("\n") }], { ...done.span, ...priced(done.reply), spanType: "REASONING", outputPayload: { plan }, status: "SUCCESS" });
      } else if (move.do === "ACT") {
        const done = await think("EXECUTOR", offered.length, (asking) => askExecutor(asking, run.messages, offered));
        if (!done) return true;
        const { text, toolCall, signature, ignored } = done.reply.value;
        const call = toolCall && { id: `call_${run.next}`, ...toolCall };
        await save(
          [{ role: "assistant", agent: "EXECUTOR", content: text, ...(call && { toolCall: call }), ...(signature && { signature: { model: done.reply.modelId, value: signature } }) }],
          { ...done.span, ...priced(done.reply), status: "SUCCESS", ...(toolCall ? { spanType: "REASONING", outputPayload: { thought: text, toolCall, ...(ignored.length && { alsoAskedFor: ignored }) } } : { spanType: "FINAL_ANSWER", outputPayload: { text } }) },
        );
      } else {
        const { answer } = move;
        const done = await think("VERIFIER", 0, (asking) => askVerifier(asking, run.goalPrompt, run.messages, answer));
        if (!done) return true;
        const { verdict, reason } = done.reply.value;
        await save([{ role: "assistant", agent: "VERIFIER", content: reason, verdict }], { ...done.span, ...priced(done.reply), spanType: "REASONING", outputPayload: { verdict, reason }, status: "SUCCESS" });
      }
    }
    // Out of time, not finished. The next request goes on from here.
    await work((tx) => tx.update(agentRuns).set({ leaseId: null, leaseUntil: null }).where(and(eq(agentRuns.id, runId), eq(agentRuns.leaseId, lease))));
    return true;
  } catch (error) {
    if (error instanceof LeaseLost) return true;
    log("error", "run.failed", { runId, error });
    await finish({ status: "FAILED", stopReason: "Something went wrong on our side, and the run stopped. The steps so far are saved." }).catch((e: unknown) => { if (!(e instanceof LeaseLost)) log("error", "run.not_closed", { runId, error: e }); });
    return true;
  }
}
