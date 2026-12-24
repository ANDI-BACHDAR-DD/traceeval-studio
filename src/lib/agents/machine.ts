import { createHash } from "node:crypto";
import type { Message, ToolCall } from "../trace/types";
import type { WorkflowConfig } from "./config";

/** Three identical calls in a row are a loop: the first, and two repeats. */
export const LOOP_AT = 3;
/** How often the verifier may send an answer back. After that the executor and the verifier disagree, and a person should look. */
export const MAX_REVISIONS = 2;

export type Move =
  | { do: "PLAN" }
  | { do: "ACT" }
  | { do: "VERIFY"; answer: string }
  /** `args` can differ from `call.args`: a person may have changed them. */
  | { do: "CALL"; call: ToolCall; args: Record<string, unknown>; approved: boolean }
  | { do: "STOP_LOOP"; call: ToolCall }
  | { do: "FINISH"; answer: string }
  | { do: "FAIL"; reason: string };

/** JSON with sorted keys, so {a, b} and {b, a} are one call. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
export const callHash = (call: Pick<ToolCall, "name" | "args">) => createHash("sha256").update(`${call.name}\n${canonical(call.args)}`).digest("hex");

/** How many times in a row the last tool call has been asked for, counting itself. Whether it ran, failed or was rejected does not matter. */
export function repeats(messages: Message[]): number {
  const hashes = messages.flatMap((m) => (m.role === "assistant" && m.toolCall ? [callHash(m.toolCall)] : []));
  let n = 0;
  while (n < hashes.length && hashes[hashes.length - 1 - n] === hashes.at(-1)) n++;
  return n;
}

type Said = Extract<Message, { role: "assistant" }>;
const answerBefore = (messages: Message[]) => messages.findLast((m): m is Said => m.role === "assistant" && m.agent === "EXECUTOR")?.content ?? "";

/**
 * The state machine. What comes next follows from the conversation alone, and the conversation is stored with every step.
 * So resuming after a crash, after a person's answer, or from an older step is one and the same thing.
 */
export function nextMove(config: Pick<WorkflowConfig, "orchestrationMode">, messages: Message[]): Move {
  const last = messages.at(-1);
  const team = config.orchestrationMode === "PLANNER_EXECUTOR_VERIFIER";
  if (!last) return { do: "FAIL", reason: "The run has no goal." };
  if (last.role === "user") return { do: team ? "PLAN" : "ACT" };
  if (last.role === "tool") return { do: "ACT" };
  if (last.role === "approver") {
    if (last.decision === "REJECT") return { do: "ACT" };
    const asked = messages.findLast((m) => m.role === "assistant" && m.toolCall?.id === last.callId);
    if (asked?.role !== "assistant" || !asked.toolCall) return { do: "FAIL", reason: "The approved call is missing from the conversation." };
    return { do: "CALL", call: asked.toolCall, args: last.args ?? asked.toolCall.args, approved: true };
  }
  if (last.agent === "PLANNER") return { do: "ACT" };
  if (last.agent === "VERIFIER") {
    if (last.verdict !== "REVISE") return { do: "FINISH", answer: answerBefore(messages) };
    const sentBack = messages.filter((m) => m.role === "assistant" && m.verdict === "REVISE").length;
    return sentBack > MAX_REVISIONS ? { do: "FAIL", reason: `The verifier sent the answer back ${sentBack} times. Its last reason: ${last.content}` } : { do: "ACT" };
  }
  if (last.toolCall) return repeats(messages) >= LOOP_AT ? { do: "STOP_LOOP", call: last.toolCall } : { do: "CALL", call: last.toolCall, args: last.toolCall.args, approved: false };
  return team ? { do: "VERIFY", answer: last.content } : { do: "FINISH", answer: last.content };
}
