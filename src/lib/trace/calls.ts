import type { Message } from "./types";

type Json = Record<string, unknown>;
/** What became of a call. REFUSED: the tool said no. REJECTED: whoever approves said no. NOT_RUN: it still waits, or was stopped as a loop. */
export type CallOutcome = "RAN" | "REFUSED" | "REJECTED" | "NOT_RUN";
export type Call = { n: number; name: string; /** What the agent asked for. */ args: Json; /** What it ran with, when a person changed it. */ changed?: Json; outcome: CallOutcome; result?: Json; feedback?: string };

/** Every tool call of a conversation with what came of it, in order. Read from the messages, so it holds for any run and any step. */
export function callsOf(messages: Message[]): Call[] {
  const calls = new Map<string, Call>();
  for (const m of messages) {
    if (m.role === "assistant" && m.toolCall) calls.set(m.toolCall.id, { n: calls.size + 1, name: m.toolCall.name, args: m.toolCall.args, outcome: "NOT_RUN" });
    const call = m.role === "approver" || m.role === "tool" ? calls.get(m.callId) : undefined;
    if (!call) continue;
    if (m.role === "tool") Object.assign(call, { outcome: typeof m.content.error === "string" ? "REFUSED" : "RAN", result: m.content });
    else if (m.role === "approver" && m.decision === "REJECT") Object.assign(call, { outcome: "REJECTED", feedback: m.feedback ?? "No reason given." });
    else if (m.role === "approver" && m.args) call.changed = m.args;
  }
  return [...calls.values()];
}
