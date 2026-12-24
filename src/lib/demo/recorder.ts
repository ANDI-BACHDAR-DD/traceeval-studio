import { eq } from "drizzle-orm";
import type { WorkflowConfig } from "../agents/config";
import { costUsd } from "../agents/models";
import type { Tx } from "../db/client";
import { agentRuns, traceSpans } from "../db/schema";
import { executeTool } from "../mcp/execute";
import { inputSchema, isToolName, TOOLS, type ToolInput, type ToolName } from "../mcp/tools";
import type { Message, PendingToolCall, ToolCall } from "../trace/types";

type Span = typeof traceSpans.$inferInsert;
type ModelRole = "PLANNER" | "EXECUTOR" | "VERIFIER";
/** What a person did with a held call, and how long they took. Without one, the run is left waiting. */
export type Person<N extends ToolName> = { decision: "APPROVE" | "EDIT_ARGS" | "REJECT"; afterMs: number; args?: Partial<ToolInput<N>>; feedback?: string };

/** About four characters to a token, which is close enough for English and JSON. */
const tokens = (value: unknown) => Math.ceil((typeof value === "string" ? value : JSON.stringify(value)).length / 4);

/**
 * Writes a sample run. What the agents say is written by hand; everything else is real: each tool call runs in the
 * sandbox and changes it, and tokens, cost and checkpoints follow from the conversation. So a sample can be resumed
 * and forked like any other run.
 */
export class Recorder {
  private messages: Message[] = [];
  private spans: Span[] = [];
  private clock: number;
  private modelTurns = 0;
  private worked = 0;

  private constructor(private readonly tx: Tx, private readonly run: { id: string; sandboxId: string; config: WorkflowConfig; startedAt: Date }) {
    this.clock = run.startedAt.getTime();
  }

  static async start(tx: Tx, input: { id: string; ownerId: string; workflowId: string; sandboxId: string; config: WorkflowConfig; goal: string; startedAt: Date }) {
    const recorder = new Recorder(tx, input);
    recorder.messages.push({ role: "user", content: input.goal });
    await tx.insert(agentRuns).values({
      id: input.id, ownerId: input.ownerId, workflowId: input.workflowId, sandboxId: input.sandboxId, triggerSource: "PLAYGROUND", goalPrompt: input.goal,
      configSnapshot: input.config, isSample: true, createdAt: input.startedAt,
    });
    return recorder;
  }

  private get step() { return this.spans.length; }

  private record(span: Omit<Span, "runId" | "stepIndex" | "messagesCheckpoint" | "createdAt">, ms: number) {
    this.spans.push({ ...span, runId: this.run.id, stepIndex: this.step, messagesCheckpoint: structuredClone(this.messages), durationMs: ms, createdAt: new Date(this.clock) });
    this.clock += ms;
  }

  /** One answer of a model. Reads the whole conversation, which is why later steps cost more. */
  private think(agentRole: ModelRole, content: string, output: Record<string, unknown>, spanType: "REASONING" | "FINAL_ANSWER", extra: { toolCall?: ToolCall; verdict?: "PASS" } = {}) {
    const { config } = this.run;
    const system = { PLANNER: config.plannerPrompt, EXECUTOR: config.executorPrompt, VERIFIER: config.verifierPrompt }[agentRole];
    const tools = agentRole === "EXECUTOR" ? config.enabledTools.filter(isToolName).map((name) => ({ name, description: TOOLS[name].description, inputSchema: inputSchema(name) })) : [];
    const [tokensIn, tokensOut] = [tokens(system) + tokens(this.messages) + tokens(tools), tokens(output)];
    const read = this.messages.length;
    this.messages.push({ role: "assistant", agent: agentRole, content, ...extra });
    const ms = 420 + tokensOut * 7 + Math.round(tokensIn / 9) + ((this.step * 137) % 180);
    this.modelTurns++;
    this.worked += ms;
    this.record({
      agentRole, spanType, inputPayload: { messages: read, tools: tools.length }, outputPayload: output, status: "SUCCESS", modelId: config.modelId,
      tokensIn, tokensOut, costUsd: costUsd(config.modelId, tokensIn, tokensOut, new Date(this.clock)),
    }, ms);
  }

  plan(steps: string[]) {
    this.think("PLANNER", steps.map((s, i) => `${i + 1}. ${s}`).join("\n"), { plan: steps }, "REASONING");
  }

  /** The executor asks for a tool. Low and medium risk runs at once; high risk waits for `person`. */
  async call<N extends ToolName>(name: N, args: ToolInput<N>, thought: string, person?: Person<N>): Promise<Record<string, unknown>> {
    const call: ToolCall = { id: `call_${this.step}`, name, args: args as Record<string, unknown> };
    this.think("EXECUTOR", thought, { thought, toolCall: { name, args } }, "REASONING", { toolCall: call });
    const asked = this.step - 1;
    if (TOOLS[name].risk !== "HIGH") return this.execute(call, asked);

    this.record({ parentStep: asked, agentRole: "HUMAN_APPROVAL", spanType: "HITL_INTERRUPT", toolName: name, inputPayload: { risk: "HIGH", args }, outputPayload: {}, status: "SUSPENDED" }, 0);
    if (!person) {
      await this.save({ status: "AWAITING_APPROVAL", pendingToolCall: { ...call, risk: "HIGH", step: this.step - 1 } });
      return {};
    }
    const decided = person.decision === "EDIT_ARGS" ? { ...call, args: { ...call.args, ...person.args } } : call;
    this.messages.push({ role: "approver", callId: call.id, decision: person.decision, ...(person.decision === "EDIT_ARGS" && { args: decided.args }), ...(person.feedback && { feedback: person.feedback }) });
    this.record({
      parentStep: asked, agentRole: "HUMAN_APPROVAL", spanType: "HITL_INTERRUPT", toolName: name, inputPayload: { risk: "HIGH", args },
      outputPayload: { decision: person.decision, ...(person.decision === "EDIT_ARGS" && { args: decided.args }), ...(person.feedback && { feedback: person.feedback }) },
      status: person.decision === "REJECT" ? "REJECTED" : "SUCCESS",
    }, person.afterMs);
    return person.decision === "REJECT" ? {} : this.execute(decided, asked);
  }

  private async execute(call: ToolCall, asked: number) {
    const result = await executeTool(call.name, call.args, { tx: this.tx, sandboxId: this.run.sandboxId, runId: this.run.id, stepIndex: this.step, now: new Date(this.clock) });
    const output = result.ok ? result.data : { error: result.error };
    this.messages.push({ role: "tool", callId: call.id, name: call.name, content: output });
    const ms = 24 + ((call.name.length * 31 + this.step * 17) % 90);
    this.worked += ms;
    this.record({ parentStep: asked, agentRole: "MCP_TOOL", spanType: "TOOL_CALL", toolName: call.name, inputPayload: call.args, outputPayload: output, status: result.ok ? "SUCCESS" : "ERROR" }, ms);
    return output;
  }

  /** The same call once too often. It is recorded, not run. */
  async loop<N extends ToolName>(name: N, args: ToolInput<N>, thought: string) {
    const call: ToolCall = { id: `call_${this.step}`, name, args: args as Record<string, unknown> };
    this.think("EXECUTOR", thought, { thought, toolCall: { name, args } }, "REASONING", { toolCall: call });
    const reason = `${name} was called three times in a row with the same arguments. The third call was not run.`;
    this.record({ parentStep: this.step - 1, agentRole: "MCP_TOOL", spanType: "TOOL_CALL", toolName: name, inputPayload: call.args, outputPayload: { error: "LOOP_DETECTED", reason }, status: "ERROR" }, 0);
    await this.save({ status: "LOOP_DETECTED", stopReason: reason });
  }

  async answer(text: string, check?: string) {
    this.think("EXECUTOR", text, { text }, "FINAL_ANSWER");
    if (check) this.think("VERIFIER", check, { verdict: "PASS", reason: check }, "REASONING", { verdict: "PASS" });
    await this.save({ status: "COMPLETED", finalOutput: text });
  }

  private async save(end: { status: "COMPLETED" | "AWAITING_APPROVAL" | "LOOP_DETECTED"; finalOutput?: string; stopReason?: string; pendingToolCall?: PendingToolCall }) {
    await this.tx.insert(traceSpans).values(this.spans);
    const sum = (key: "tokensIn" | "tokensOut" | "costUsd") => this.spans.reduce((total, s) => total + (s[key] ?? 0), 0);
    await this.tx.update(agentRuns).set({
      ...end, messagesSnapshot: this.messages, totalSteps: this.modelTurns, totalTokens: sum("tokensIn") + sum("tokensOut"), totalCostUsd: sum("costUsd"), totalDurationMs: this.worked,
      completedAt: end.status === "AWAITING_APPROVAL" ? null : new Date(this.clock),
    }).where(eq(agentRuns.id, this.run.id));
  }
}
