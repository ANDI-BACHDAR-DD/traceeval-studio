import type { AgentRole, SpanStatus, SpanType } from "./types";

export type TraceStep = { stepIndex: number; parentStep: number | null; agentRole: AgentRole; spanType: SpanType; toolName: string | null; status: SpanStatus; durationMs: number };
export type Lane = "PLANNER" | "EXECUTOR" | "TOOLS" | "VERIFIER";
export const LANES: Lane[] = ["PLANNER", "EXECUTOR", "TOOLS", "VERIFIER"];

/** `left` and `width` are shares of the whole width, from 0 to 1. */
export type Bar = { step: number; lane: Lane; left: number; width: number; kind: "MODEL" | "TOOL" | "ERROR" };
export type Hold = { step: number; left: number; width: number; state: "WAITING" | "CLEARED" | "REJECTED"; waitedMs: number };
export type Layout = { bars: Bar[]; holds: Hold[]; workMs: number };

const HOLD = 0.045;
const laneOf = (role: AgentRole): Lane => (role === "MCP_TOOL" ? "TOOLS" : role === "HUMAN_APPROVAL" ? "TOOLS" : role);

/**
 * Places the steps of a run on one time axis. Steps run one after the other, so each starts where the last one ended.
 * The time a person took is cut out and drawn as a gap of fixed width: four minutes of waiting would otherwise squeeze
 * seven seconds of work into a line. `end` leaves room after the last step for a run that is still waiting.
 */
export function layoutTrace(steps: TraceStep[]): Layout {
  const isHuman = (s: TraceStep) => s.agentRole === "HUMAN_APPROVAL";
  const workMs = steps.reduce((sum, s) => sum + (isHuman(s) ? 0 : s.durationMs), 0);
  const waits = steps.filter((s) => isHuman(s) && s.status !== "SUSPENDED");
  const open = steps.at(-1)?.status === "SUSPENDED";
  const scale = (1 - (waits.length + (open ? 1 : 0)) * HOLD) / Math.max(workMs, 1);
  const bars: Bar[] = [];
  const holds: Hold[] = [];
  let x = 0;
  for (const s of steps) {
    if (!isHuman(s)) {
      const width = s.durationMs * scale;
      bars.push({ step: s.stepIndex, lane: laneOf(s.agentRole), left: x, width, kind: s.status === "ERROR" ? "ERROR" : s.agentRole === "MCP_TOOL" ? "TOOL" : "MODEL" });
      x += width;
    } else if (s.status !== "SUSPENDED" || s === steps.at(-1)) {
      holds.push({ step: s.stepIndex, left: x, width: HOLD, state: s.status === "SUSPENDED" ? "WAITING" : s.status === "REJECTED" ? "REJECTED" : "CLEARED", waitedMs: s.durationMs });
      x += HOLD;
    }
  }
  return { bars, holds, workMs };
}
