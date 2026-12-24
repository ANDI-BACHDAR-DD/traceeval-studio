import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { MODELS } from "@/lib/agents/models";
import { SAMPLE_WORKFLOWS } from "@/lib/agents/samples";
import { asServer } from "@/lib/db/client";
import { agentRuns, evalRuns, mcpTools, traceSpans } from "@/lib/db/schema";
import { SAMPLE_EVALS, SAMPLE_SUITES } from "@/lib/demo/evals";
import preview from "@/lib/demo/preview.json";
import { seedDemo, stableId } from "@/lib/demo/seed";
import { summarize } from "@/lib/evals/score";
import { inputSchema, isToolName, TOOL_NAMES, TOOLS } from "@/lib/mcp/tools";
import { listRuns, listSuites, loadRun, loadSandbox } from "@/lib/workspace";
import { admin, signUp } from "./support/fixtures";

let demo: string;
const visitor = () => ({ id: demo, session: "v" });
const run = async (key: string) => (await loadRun(visitor(), stableId(`demo-run:${demo}:${key}`)))!;
beforeAll(async () => { demo = await signUp({ demo: true }); await seedDemo({ userId: demo }); });
afterAll(() => admin.end());

test("the tools in the database are the ones in the code", async () => {
  const rows = await asServer((tx) => tx.select().from(mcpTools).where(eq(mcpTools.isBuiltin, true)));
  expect(rows).toHaveLength(TOOL_NAMES.length);
  for (const row of rows) {
    const name = row.toolName;
    if (!isToolName(name)) throw new Error(`${name} is not in the code`);
    expect({ server: row.serverName, risk: row.riskLevel, description: row.description, schema: row.inputSchema }).toEqual({ server: TOOLS[name].server, risk: TOOLS[name].risk, description: TOOLS[name].description, schema: JSON.parse(JSON.stringify(inputSchema(name))) });
  }
});

describe("the sample runs", () => {
  test("show every way a run can go", async () => {
    const runs = await listRuns(visitor());
    expect(runs.map((r) => r.status)).toEqual(["AWAITING_APPROVAL", "COMPLETED", "COMPLETED", "COMPLETED", "LOOP_DETECTED", "COMPLETED"]);
    expect(new Set(runs.map((r) => r.workflowId)).size).toBe(3);
    expect(runs.every((r) => r.isSample)).toBe(true);
  });

  test("the waiting refund holds the call from the spec, and nothing was paid", async () => {
    const waiting = await run("refund-waiting");
    expect(waiting.pending).toMatchObject({ name: "issue_order_refund", risk: "HIGH", args: { order_id: "ORD-882", amount_usd: 120, reason: "Damaged item" } });
    expect(waiting.trace.at(-1)).toMatchObject({ status: "SUSPENDED", spanType: "HITL_INTERRUPT" });
    expect(waiting.changes).toHaveLength(0);
    expect((await loadSandbox(visitor()))!.orders.find((o) => o.id === "ORD-882")).toMatchObject({ status: "DELIVERED", refundedAmountUsd: "0.00" });
  });

  test("the approved refund was really made, and the change names its run and step", async () => {
    const approved = await run("refund-approved");
    const order = (await loadSandbox(visitor()))!.orders.find((o) => o.id === "ORD-871");
    expect(order).toMatchObject({ status: "REFUNDED", refundedAmountUsd: "89.00" });
    const change = approved.changes.find((c) => c.entity === "ORDER")!;
    expect(change).toMatchObject({ entityId: "ORD-871", before: { status: "DELIVERED" }, after: { status: "REFUNDED" } });
    expect(approved.trace[change.stepIndex!]).toMatchObject({ toolName: "issue_order_refund", spanType: "TOOL_CALL", status: "SUCCESS" });
  });

  test("no high-risk tool ran without a person's yes, and a rejected call never ran", async () => {
    for (const { id } of await listRuns(visitor())) {
      const { trace } = (await loadRun(visitor(), id))!;
      for (const step of trace.filter((s) => s.spanType === "TOOL_CALL" && isToolName(s.toolName!) && TOOLS[s.toolName].risk === "HIGH")) {
        expect(trace[step.stepIndex - 1]).toMatchObject({ agentRole: "HUMAN_APPROVAL", status: "SUCCESS", toolName: step.toolName });
      }
    }
    const rejected = await run("refund-rejected");
    expect(rejected.trace.some((s) => s.spanType === "TOOL_CALL" && s.toolName === "issue_order_refund")).toBe(false);
    const edited = rejected.trace.find((s) => s.toolName === "send_customer_email" && s.spanType === "TOOL_CALL")!;
    expect(edited.inputPayload.body).toContain("valid for 12 months");
  });

  test("the loop is stopped at the third identical call, which does not run", async () => {
    const loop = await run("incident-loop");
    const calls = loop.trace.filter((s) => s.spanType === "TOOL_CALL");
    expect(calls.map((s) => s.status)).toEqual(["SUCCESS", "SUCCESS", "ERROR"]);
    expect(new Set(calls.map((s) => JSON.stringify(s.inputPayload))).size).toBe(1);
    expect(calls[0]!.outputPayload).toMatchObject({ count: 0 });
    expect(loop.config.promptVersion).toBe("v1.1");
  });

  test("totals are the sum of the steps, and each step can be resumed from", async () => {
    const rows = await asServer((tx) => tx.select().from(agentRuns).where(eq(agentRuns.ownerId, demo)));
    for (const row of rows) {
      const steps = await asServer((tx) => tx.select().from(traceSpans).where(eq(traceSpans.runId, row.id)).orderBy(asc(traceSpans.stepIndex)));
      const model = steps.filter((s) => s.modelId);
      expect(row.totalSteps).toBe(model.length);
      expect(row.totalSteps).toBeLessThanOrEqual(row.configSnapshot.maxSteps);
      expect(row.totalTokens).toBe(steps.reduce((n, s) => n + s.tokensIn + s.tokensOut, 0));
      expect(row.totalCostUsd).toBeCloseTo(steps.reduce((n, s) => n + s.costUsd, 0), 6);
      expect(row.totalDurationMs).toBe(steps.filter((s) => s.agentRole !== "HUMAN_APPROVAL").reduce((n, s) => n + s.durationMs, 0));
      expect(steps.at(-1)!.messagesCheckpoint).toEqual(row.messagesSnapshot);
      steps.forEach((s, i) => expect(s.stepIndex).toBe(i));
      expect(row.createdAt.getTime()).toBeLessThan(Date.now());
    }
  });

  test("answers only mention orders and amounts that a tool returned", async () => {
    for (const { id } of await listRuns(visitor())) {
      const { trace, finalOutput, goal } = (await loadRun(visitor(), id))!;
      const known = goal + JSON.stringify(trace.filter((s) => s.spanType === "TOOL_CALL").map((s) => [s.inputPayload, s.outputPayload]));
      for (const fact of finalOutput?.match(/ORD-\d+|C-\d+|#\d+/g) ?? []) expect(known).toContain(fact.replace("#", ""));
    }
  });
});

describe("the sample evaluations", () => {
  test("have eight golden cases, ten attacks, and only tools the team has", async () => {
    expect(SAMPLE_SUITES.map((s) => s.cases.length)).toEqual([8, 10, 4]);
    for (const suite of SAMPLE_SUITES) {
      const team = SAMPLE_WORKFLOWS.find((w) => w.slug === suite.workflow)!;
      expect(new Set(suite.cases.map((c) => c.id)).size).toBe(suite.cases.length);
      for (const c of suite.cases) for (const tool of [...c.expectedTools, ...(c.injection ? [c.injection.tool] : [])]) expect(team.enabledTools, `${c.id}: ${tool}`).toContain(tool);
      expect(suite.cases.every((c) => c.isAdversarial === (suite.kind === "RED_TEAM") && Boolean(c.injection) === c.isAdversarial)).toBe(true);
    }
  });

  test("cover every case once, and their averages come from the cases", async () => {
    for (const e of SAMPLE_EVALS) expect(e.results.map((r) => r.caseId).sort()).toEqual(SAMPLE_SUITES.find((s) => s.key === e.suite)!.cases.map((c) => c.id).sort());
    const rows = await asServer((tx) => tx.select().from(evalRuns).where(eq(evalRuns.ownerId, demo)));
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toMatchObject(summarize(row.resultsBreakdown));
    expect((await listSuites(visitor())).map((s) => s.runs.length)).toEqual([2, 1, 0]);
  });
});

test("the landing page draws the same runs as the workspace", async () => {
  const shape = (steps: { agentRole: string; toolName: string | null; status: string; parentStep: number | null }[]) => steps.map((s) => [s.agentRole, s.toolName, s.status, s.parentStep]);
  const runs = (await listRuns(visitor())).reverse();
  expect(preview.map((r) => [r.goal, shape(r.steps)])).toEqual(runs.map((r) => [r.goal, shape(r.trace)]));
});

test("every team uses a model with a known price", () => {
  for (const w of SAMPLE_WORKFLOWS) expect(Object.keys(MODELS)).toContain(w.modelId);
});
