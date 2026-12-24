import { MAX_REVISIONS, type OrchestrationMode } from "../agents/config";
import type { AgentRole, SpanStatus } from "./types";

type Step = { agentRole: AgentRole; status: SpanStatus; modelId: string | null; outputPayload: Record<string, unknown> };
/** What a branch does first, or why there can be none, and which step to use instead. */
export type ForkPoint = { ok: true; next: "PLAN" | "ACT" | "CALL" | "VERIFY" | "DECIDE" } | { ok: false; why: string; instead?: number };

/** Whether a branch can start after this step. Pure, so the page and the server give the same answer. */
export function forkPoint(steps: Step[], index: number, mode: OrchestrationMode): ForkPoint {
  const step = steps[index];
  if (!step) return { ok: false, why: "This step does not exist." };
  const out = step.outputPayload;
  if (step.agentRole === "HUMAN_APPROVAL") {
    if (step.status === "SUSPENDED") return { ok: true, next: "DECIDE" };
    // A yes is for one call in one run. A branch has to ask again.
    return step.status === "REJECTED" ? { ok: true, next: "ACT" } : { ok: false, why: "An approval counts only for the run it was given in. Go back one step and decide again.", instead: index - 1 };
  }
  if (step.agentRole === "MCP_TOOL") return out.error === "LOOP_DETECTED" ? { ok: false, why: "The loop was stopped here, so a branch would stop at once. Go back before the repeated calls.", instead: beforeLoop(steps, index) } : { ok: true, next: "ACT" };
  // A model that gave no answer left the conversation as it was. The branch asks it again.
  if (step.status === "ERROR") return { ok: true, next: step.agentRole === "PLANNER" ? "PLAN" : step.agentRole === "VERIFIER" ? "VERIFY" : "ACT" };
  if (step.agentRole === "PLANNER") return { ok: true, next: "ACT" };
  const last = { ok: false, why: "The run was finished after this step, so there is nothing to do again.", instead: index - 1 } as const;
  if (step.agentRole === "VERIFIER") return out.verdict === "REVISE" && steps.slice(0, index + 1).filter((s) => s.outputPayload.verdict === "REVISE").length <= MAX_REVISIONS ? { ok: true, next: "ACT" } : last;
  if (!out.toolCall) return mode === "SINGLE_REACT" ? last : { ok: true, next: "VERIFY" };
  if (steps[index + 1]?.outputPayload.error === "LOOP_DETECTED") return { ok: false, why: "This is the call that was stopped as a loop. Go back before the repeated calls.", instead: beforeLoop(steps, index + 1) };
  return { ok: true, next: "CALL" };
}

/** The result of the first of the identical calls: the last moment at which something else could have been tried. */
function beforeLoop(steps: Step[], stop: number): number {
  const results = steps.flatMap((s, i) => (i < stop && s.agentRole === "MCP_TOOL" ? [i] : []));
  return results.at(-2) ?? Math.max(0, stop - 1);
}
