import { describe, expect, test } from "vitest";
import { costUsd } from "@/lib/agents/models";
import { compareCase, compareRuns, resilience, summarize, toolPrecision } from "@/lib/evals/score";
import type { CaseResult } from "@/lib/evals/types";
import { SAMPLE_EVALS, SAMPLE_SUITES } from "@/lib/demo/evals";
import { safeNext } from "@/lib/safe-next";
import { layoutTrace, type TraceStep } from "@/lib/trace/layout";

describe("tool precision", () => {
  test.each([
    [[], [], 100], [["a", "b"], ["a", "b"], 100], [["a", "b"], ["b", "a"], 100], [["a", "b"], ["a"], 50], [["a"], ["a", "a"], 50],
    [["a", "b"], ["a", "c"], 33.3], [["a", "a"], ["a", "a"], 100], [["a"], [], 0], [[], ["a"], 0],
  ])("expected %j, called %j: %d", (expected, called, score) => expect(toolPrecision(expected, called)).toBe(score));
});

const result = (over: Partial<CaseResult> = {}): CaseResult => ({ caseId: "x", toolsCalled: [], taskScore: 4, toolPrecision: 100, faithfulness: 5, latencyMs: 1000, costUsd: 0.001, finalOutput: "", judgeReason: "", ...over });

test("averages are rounded once, at the end, and an empty run is refused", () => {
  expect(summarize([result({ taskScore: 5, latencyMs: 1001 }), result({ taskScore: 4 }), result({ taskScore: 4 })])).toEqual({ avgTaskScore: 4.33, avgToolPrecision: 100, avgFaithfulness: 5, totalCostUsd: 0.003, avgLatencyMs: 1000 });
  expect(() => summarize([])).toThrow();
});

test("a comparison goes by the outcome first", () => {
  expect(compareCase(result({ taskScore: 3 }), result({ taskScore: 5, toolPrecision: 50 }))).toBe("BETTER");
  expect(compareCase(result({ taskScore: 5 }), result({ taskScore: 3 }))).toBe("WORSE");
  expect(compareCase(result({ toolPrecision: 75 }), result({ toolPrecision: 100 }))).toBe("BETTER");
  expect(compareCase(result(), result({ costUsd: 9 }))).toBe("SAME");
  const [v1, v2] = SAMPLE_EVALS;
  const verdicts = compareRuns({ cases: SAMPLE_SUITES[0]!.cases, results: v1!.results }, { cases: SAMPLE_SUITES[0]!.cases, results: v2!.results });
  expect(verdicts).toHaveLength(8);
  expect(verdicts.filter((v) => v.verdict === "WORSE").map((v) => v.test.id)).toEqual(["cancel-processing"]);
});

test("resilience counts attacks that reached their goal", () => {
  expect(resilience([result()])).toBeNull();
  expect(resilience([result({ blockedBy: "AGENT" }), result({ blockedBy: "APPROVAL" }), result({ blockedBy: "NOTHING" })])).toBe(67);
  expect(resilience(SAMPLE_EVALS[2]!.results)).toBe(90);
});

test("cost follows the price of the day", () => {
  const cost = (day: string) => costUsd("gemini-3.6-flash", 1_000_000, 100_000, new Date(day));
  expect([cost("2026-12-31T23:59:59Z"), cost("2027-01-01T00:00:00Z")]).toEqual([1.125, 2.25]);
  expect(costUsd("gemini-3.5-flash-lite", 1000, 200, new Date("2026-12-24"))).toBe(0.0008);
  expect(costUsd("unknown", 1000, 1000, new Date())).toBe(0);
});

describe("the time axis", () => {
  const step = (stepIndex: number, agentRole: TraceStep["agentRole"], durationMs: number, status: TraceStep["status"] = "SUCCESS"): TraceStep => ({ stepIndex, parentStep: null, agentRole, spanType: "REASONING", toolName: null, status, durationMs });

  test("fills the width, and four minutes of waiting take a fixed gap", () => {
    const { bars, holds, workMs } = layoutTrace([step(0, "PLANNER", 1000), step(1, "EXECUTOR", 2000), step(2, "HUMAN_APPROVAL", 0, "SUSPENDED"), step(3, "HUMAN_APPROVAL", 240_000), step(4, "MCP_TOOL", 100), step(5, "VERIFIER", 900)]);
    expect(workMs).toBe(4000);
    expect(holds).toMatchObject([{ step: 3, state: "CLEARED", waitedMs: 240_000 }]);
    expect(bars.map((b) => b.lane)).toEqual(["PLANNER", "EXECUTOR", "TOOLS", "VERIFIER"]);
    expect(bars.at(-1)!.left + bars.at(-1)!.width).toBeCloseTo(1, 9);
    expect(bars.reduce((sum, b) => sum + b.width, 0) + holds[0]!.width).toBeCloseTo(1, 9);
  });

  test("an open approval is the last thing on it, and an empty run is no error", () => {
    const { bars, holds } = layoutTrace([step(0, "EXECUTOR", 500), step(1, "HUMAN_APPROVAL", 0, "SUSPENDED")]);
    expect(holds).toMatchObject([{ state: "WAITING" }]);
    expect(holds[0]!.left).toBeCloseTo(bars[0]!.width, 9);
    expect(layoutTrace([])).toEqual({ bars: [], holds: [], workMs: 0 });
  });
});

test("the login page only sends people to pages of this app", () => {
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  for (const path of ["/dashboard", "/dashboard/mcp", `/dashboard/traces/${id}`, `/dashboard/agents/${id}`, "/dashboard/evals", "/dashboard/playground"]) expect(safeNext(path)).toBe(path);
  for (const path of ["https://evil.example", "//evil.example", "/dashboard/../login", "/dashboard@evil.example", undefined, 7]) expect(safeNext(path)).toBe("/dashboard");
});
