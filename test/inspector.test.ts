import { describe, expect, test } from "vitest";
import { layoutFlame, type FlameStep } from "@/lib/trace/flame";
import { buildGraph, NODE_HEIGHT, type GraphStep } from "@/lib/trace/graph";

const step = (stepIndex: number, agentRole: FlameStep["agentRole"], durationMs: number, more: Partial<FlameStep> = {}): FlameStep => ({ stepIndex, agentRole, toolName: null, status: "SUCCESS", durationMs, tokensIn: 0, tokensOut: 0, costUsd: 0, ...more });
const run = [
  step(0, "PLANNER", 1000, { tokensIn: 90, tokensOut: 10, costUsd: 0.001 }), step(1, "EXECUTOR", 2000, { tokensIn: 150, tokensOut: 50, costUsd: 0.002 }), step(2, "MCP_TOOL", 500, { toolName: "read" }),
  step(3, "EXECUTOR", 1500, { tokensIn: 300, tokensOut: 100, costUsd: 0.004 }), step(4, "HUMAN_APPROVAL", 0, { status: "SUSPENDED" }), step(5, "HUMAN_APPROVAL", 90_000), step(6, "MCP_TOOL", 500, { toolName: "pay" }), step(7, "VERIFIER", 500, { tokensIn: 250, tokensOut: 50, costUsd: 0.003 }),
];

describe("the flamegraph", () => {
  test.each(["TIME", "TOKENS", "COST"] as const)("in %s, every row fills the whole width and a parent is as wide as its children", (metric) => {
    const { bars, holds } = layoutFlame(run, metric);
    const waits = holds.reduce((n, h) => n + h.width, 0);
    const width = (row: number) => bars.filter((b) => b.row === row).reduce((n, b) => n + b.width, 0);
    expect(width(0)).toBe(1);
    expect(width(1)).toBeCloseTo(1, 9);
    expect(width(2) + waits).toBeCloseTo(1, 9);
    for (const group of bars.filter((b) => b.row === 1)) {
      const inside = bars.filter((b) => b.row === 2 && b.left >= group.left - 1e-9 && b.left + b.width <= group.left + group.width + 1e-9);
      expect(inside.reduce((n, b) => n + b.value, 0)).toBeCloseTo(group.value, 9);
    }
  });

  test("puts tools and waiting under the executor, and waiting only on the time axis", () => {
    const time = layoutFlame(run, "TIME");
    expect(time.bars.filter((b) => b.row === 1).map((b) => [b.label, b.value])).toEqual([["Planner", 1000], ["Executor", 4500], ["Verifier", 500]]);
    expect(time.holds).toMatchObject([{ step: 5, state: "CLEARED", waitedMs: 90_000 }]);
    expect(time.total).toBe(6000);
    const tokens = layoutFlame(run, "TOKENS");
    expect(tokens.holds).toEqual([]);
    expect(tokens.bars.filter((b) => b.row === 2).map((b) => [b.label, b.value, b.read])).toEqual([["Turn 1", 100, 0.9], ["Turn 2", 200, 0.75], ["Turn 3", 400, 0.75], ["Turn 4", 300, 250 / 300]]);
    expect(layoutFlame(run, "COST").total).toBeCloseTo(0.01, 9);
  });

  test("shows an open hold at the end, and survives a run without any steps, time or cost", () => {
    expect(layoutFlame(run.slice(0, 5), "TIME").holds).toMatchObject([{ step: 4, state: "WAITING" }]);
    expect(layoutFlame([], "TIME")).toEqual({ bars: [], holds: [], total: 0 });
    expect(layoutFlame([step(0, "EXECUTOR", 0)], "COST")).toEqual({ bars: [], holds: [], total: 0 });
  });
});

describe("the graph", () => {
  const tools = [{ name: "read", risk: "LOW" as const }, { name: "tell", risk: "MEDIUM" as const }, { name: "pay", risk: "HIGH" as const }, { name: "mail", risk: "HIGH" as const }];
  const steps: GraphStep[] = run.map((s) => ({ stepIndex: s.stepIndex, agentRole: s.agentRole, toolName: s.toolName, outputPayload: {} }));

  test("leads to high-risk tools only through a person", () => {
    const { edges } = buildGraph({ mode: "PLANNER_EXECUTOR_VERIFIER", tools, narrow: false });
    const into = (name: string) => edges.filter((e) => e.target === `tool:${name}`).map((e) => e.source);
    expect([into("read"), into("tell"), into("pay"), into("mail")]).toEqual([["EXECUTOR"], ["EXECUTOR"], ["PERSON"], ["PERSON"]]);
    expect(edges.every((e) => e.used === null)).toBe(true);
  });

  test("knows which way a run went, and where it never was", () => {
    const { nodes, edges } = buildGraph({ mode: "PLANNER_EXECUTOR_VERIFIER", tools, steps, narrow: false });
    expect(Object.fromEntries(nodes.map((n) => [n.id, n.steps]))).toEqual({ PLANNER: [0], EXECUTOR: [1, 3], VERIFIER: [7], PERSON: [4, 5], "tool:read": [2], "tool:tell": [], "tool:pay": [6], "tool:mail": [] });
    expect(edges.filter((e) => !e.used).map((e) => e.id)).toEqual(["to:tell", "to:mail"]);
    // Nothing was sent back, so that line is left out.
    expect(edges.some((e) => e.id === "back")).toBe(false);
    const back = buildGraph({ mode: "PLANNER_EXECUTOR_VERIFIER", tools, steps: [...steps, { stepIndex: 8, agentRole: "VERIFIER", toolName: null, outputPayload: { verdict: "REVISE" } }], narrow: false });
    expect(back.edges.find((e) => e.id === "back")).toMatchObject({ used: true });
  });

  test("shows a tool that was asked for and that the team does not have", () => {
    const { nodes } = buildGraph({ mode: "SINGLE_REACT", tools: tools.slice(0, 1), steps: [{ stepIndex: 1, agentRole: "MCP_TOOL", toolName: "drop_database", outputPayload: {} }], narrow: false });
    expect(nodes.map((n) => n.id)).toEqual(["EXECUTOR", "tool:read", "tool:drop_database"]);
  });

  test.each([true, false])("no two boxes overlap (narrow: %s), and it fits a phone when it has to", (narrow) => {
    const many = Array.from({ length: 14 }, (_, i) => ({ name: `tool_${i}`, risk: (["LOW", "MEDIUM", "HIGH"] as const)[i % 3]! }));
    for (const mode of ["PLANNER_EXECUTOR_VERIFIER", "SINGLE_REACT"] as const) for (const list of [tools, many, [], tools.slice(0, 1), tools.slice(2)]) {
      const { nodes, width, height } = buildGraph({ mode, tools: list, narrow });
      for (const [i, a] of nodes.entries()) for (const b of nodes.slice(i + 1)) {
        const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + NODE_HEIGHT[a.kind] <= b.y || b.y + NODE_HEIGHT[b.kind] <= a.y;
        expect(apart, `${a.id} and ${b.id}`).toBe(true);
      }
      expect(Math.max(...nodes.map((n) => n.y + NODE_HEIGHT[n.kind]))).toBeLessThanOrEqual(height);
      if (narrow) expect(width).toBeLessThanOrEqual(375);
    }
  });
});
