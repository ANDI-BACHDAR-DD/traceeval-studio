export type RunStatus = "RUNNING" | "AWAITING_APPROVAL" | "COMPLETED" | "FAILED" | "LOOP_DETECTED";
export type TriggerSource = "PLAYGROUND" | "EVAL_SUITE" | "RED_TEAM" | "API_WEBHOOK";
export type AgentRole = "PLANNER" | "EXECUTOR" | "VERIFIER" | "MCP_TOOL" | "HUMAN_APPROVAL";
export type SpanType = "REASONING" | "TOOL_CALL" | "HITL_INTERRUPT" | "FINAL_ANSWER";
export type SpanStatus = "SUCCESS" | "SUSPENDED" | "REJECTED" | "ERROR";

type Json = Record<string, unknown>;
export type ToolCall = { id: string; name: string; args: Json };
/** The conversation, in a shape no provider owns. System prompts are in the run's config, not in here. */
export type Message =
  | { role: "user"; content: string }
  | { role: "assistant"; agent: "PLANNER" | "EXECUTOR" | "VERIFIER"; content: string; toolCall?: ToolCall }
  | { role: "tool"; callId: string; name: string; content: Json }
  /** What a person answered when a tool call was held. */
  | { role: "approver"; callId: string; decision: "APPROVE" | "EDIT_ARGS" | "REJECT"; args?: Json; feedback?: string };

/** A held call: which tool, with what, and which step asked. */
export type PendingToolCall = ToolCall & { risk: "HIGH"; step: number };
