export type RunStatus = "RUNNING" | "AWAITING_APPROVAL" | "COMPLETED" | "FAILED" | "LOOP_DETECTED";
export type TriggerSource = "PLAYGROUND" | "EVAL_SUITE" | "RED_TEAM" | "API_WEBHOOK";
export type AgentRole = "PLANNER" | "EXECUTOR" | "VERIFIER" | "MCP_TOOL" | "HUMAN_APPROVAL";
export type SpanType = "REASONING" | "TOOL_CALL" | "HITL_INTERRUPT" | "FINAL_ANSWER";
export type SpanStatus = "SUCCESS" | "SUSPENDED" | "REJECTED" | "ERROR";

/** What can be different in a branch: the instructions, the model, the limit, or what the step itself returned. */
export type ForkEdit = "executorPrompt" | "verifierPrompt" | "modelId" | "maxSteps" | "output";

type Json = Record<string, unknown>;
export type ToolCall = { id: string; name: string; args: Json };
export type Decision = "APPROVE" | "EDIT_ARGS" | "REJECT";
export type Verdict = "PASS" | "REVISE";
/** The conversation, in a shape no provider owns. System prompts are in the run's config, not in here. */
export type Message =
  | { role: "user"; content: string }
  | {
      role: "assistant"; agent: "PLANNER" | "EXECUTOR" | "VERIFIER"; content: string; toolCall?: ToolCall; verdict?: Verdict;
      /** What the provider wants back with its own tool call, and the model it came from. Opaque to everyone else. */
      signature?: { model: string; value: string };
    }
  | { role: "tool"; callId: string; name: string; content: Json }
  /** What a person answered when a tool call was held. */
  | { role: "approver"; callId: string; decision: Decision; args?: Json; feedback?: string };

/** A held call: which tool, with what, and which step asked. */
export type PendingToolCall = ToolCall & { risk: "HIGH"; step: number };
