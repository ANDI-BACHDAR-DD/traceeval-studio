import type { AgentRole, SpanStatus } from "./types";

export type FlameMetric = "TIME" | "TOKENS" | "COST";
export type FlameStep = { stepIndex: number; agentRole: AgentRole; toolName: string | null; status: SpanStatus; durationMs: number; tokensIn: number; tokensOut: number; costUsd: number };
/** Row 0 is the run, row 1 the agent at work, row 2 the single steps. `left` and `width` are shares of the whole, from 0 to 1. */
export type FlameBar = { key: string; row: 0 | 1 | 2; left: number; width: number; kind: "GROUP" | "MODEL" | "TOOL" | "ERROR"; label: string; value: number; step: number; /** Of the tokens or the cost, the part that was read rather than written. */ read?: number };
export type FlameHold = { step: number; left: number; width: number; state: "WAITING" | "CLEARED" | "REJECTED"; waitedMs: number };
export type Flame = { bars: FlameBar[]; holds: FlameHold[]; total: number };

/** A person's wait has a fixed width. In proportion, ten minutes would squeeze seven seconds of work into a line. */
const HOLD = 0.035;
const AGENT = { PLANNER: "Planner", EXECUTOR: "Executor", VERIFIER: "Verifier" } as const;
const agentOf = (role: AgentRole) => (role === "PLANNER" || role === "VERIFIER" ? role : "EXECUTOR");

/**
 * The steps of a run as a flamegraph with three levels. Everything runs one after the other, so a parent is as wide as its
 * children. Tools and holds belong to the executor that asked for them. In tokens and cost only models count.
 */
export function layoutFlame(steps: FlameStep[], metric: FlameMetric): Flame {
  const human = (s: FlameStep) => s.agentRole === "HUMAN_APPROVAL";
  const valueOf = (s: FlameStep) => (human(s) ? 0 : metric === "TIME" ? s.durationMs : metric === "TOKENS" ? s.tokensIn + s.tokensOut : s.costUsd);
  const total = steps.reduce((sum, s) => sum + valueOf(s), 0);
  // A hold that was answered is drawn once, at the answer. An open one is the last step.
  const shown = metric === "TIME" ? steps.filter((s, i) => human(s) && (s.status !== "SUSPENDED" || i === steps.length - 1)) : [];
  const scale = total > 0 ? (1 - shown.length * HOLD) / total : 0;
  const bars: FlameBar[] = [];
  const holds: FlameHold[] = [];
  let x = 0;
  let group: FlameBar | undefined;
  let groupAgent = "";
  for (const s of steps) {
    const agent = agentOf(s.agentRole);
    if (agent !== groupAgent) {
      groupAgent = agent;
      group = { key: `group-${s.stepIndex}`, row: 1, left: x, width: 0, kind: "GROUP", label: AGENT[agent], value: 0, step: s.stepIndex };
      bars.push(group);
    }
    if (shown.includes(s)) {
      holds.push({ step: s.stepIndex, left: x, width: HOLD, state: s.status === "SUSPENDED" ? "WAITING" : s.status === "REJECTED" ? "REJECTED" : "CLEARED", waitedMs: s.durationMs });
      x += HOLD;
      group!.width += HOLD;
      continue;
    }
    const value = valueOf(s);
    if (human(s) || (metric !== "TIME" && s.agentRole === "MCP_TOOL")) continue;
    const tool = s.agentRole === "MCP_TOOL";
    bars.push({
      key: `step-${s.stepIndex}`, row: 2, left: x, width: value * scale, kind: s.status === "ERROR" ? "ERROR" : tool ? "TOOL" : "MODEL", label: tool ? (s.toolName ?? "Tool") : `Turn ${steps.filter((t) => t.stepIndex <= s.stepIndex && t.agentRole !== "MCP_TOOL" && !human(t)).length}`, value, step: s.stepIndex,
      ...(metric === "TOKENS" && value > 0 && { read: s.tokensIn / value }),
    });
    x += value * scale;
    group!.width += value * scale;
    group!.value += value;
  }
  if (steps.length) bars.unshift({ key: "run", row: 0, left: 0, width: total > 0 || holds.length ? 1 : 0, kind: "GROUP", label: "Run", value: total, step: steps[0]!.stepIndex });
  return { bars: bars.filter((b) => b.width > 0), holds, total };
}
