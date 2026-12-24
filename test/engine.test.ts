import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { answerCall, drive, startRun, type EngineEvent } from "@/lib/agents/engine";
import { asServer, asUser, type Actor } from "@/lib/db/client";
import { agentRuns, traceSpans } from "@/lib/db/schema";
import { addStarterTeams, seedDemo, stableId } from "@/lib/demo/seed";
import { listWorkflows, viewRun } from "@/lib/workspace";
import { admin, signUp } from "./support/fixtures";
import { actor, type Line } from "./support/model";

let owner: string, demo: string;
beforeAll(async () => {
  [owner, demo] = [await signUp(), await signUp({ demo: true })];
  await asServer((tx) => addStarterTeams(tx, owner));
  await seedDemo({ userId: demo });
});
afterAll(() => admin.end());

const PASS: Line = { verdict: "PASS", reason: "Every fact is in the tool results." };
const PLAN: Line = { plan: ["Read the order", "Refund it"] };
const refund = { order_id: "ORD-882", amount_usd: 120, reason: "Damaged item" };
const start = async (who: Actor = owner, slug = "refund-resolution") => startRun(who, { workflowId: (await listWorkflows(who)).find((w) => w.slug === slug)!.id, goal: "C-104 says ORD-882 arrived damaged." });
const view = async (id: string, who: Actor = owner) => (await viewRun(who, id))!;
const kinds = (steps: { agentRole: string; toolName: string | null; status: string }[]) => steps.map((s) => [s.agentRole, s.toolName, s.status].filter(Boolean).join(" "));
const order = async (runId: string, id = "ORD-882") => (await admin<{ status: string; refunded: string }[]>`select o.status, o.refunded_amount_usd as refunded from traceeval.sandbox_commerce_orders o join traceeval.agent_runs r using (sandbox_id) where r.id = ${runId} and o.id = ${id}`)[0];

/** A refund that waits for a person, two model turns after the plan. */
async function held(after: Line[] = [], who: Actor = owner) {
  const id = await start(who);
  const model = actor([PLAN, { call: ["query_orders", { order_id: "ORD-882" }], say: "I read the order." }, { call: ["issue_order_refund", refund], say: "It is eligible." }, ...after]);
  await drive(who, id, { source: model.source });
  const pending = (await view(id, who)).pending!;
  return { id, model, callId: pending.id, resume: () => drive(who, id, { source: model.source }) };
}

describe("a run", () => {
  test("plans, reads, waits for a yes, pays, answers and is checked", async () => {
    const { id, model, callId, resume } = await held([{ say: "ORD-882 was refunded: $120." }, PASS]);
    const waiting = await view(id);
    expect(kinds(waiting.trace)).toEqual(["PLANNER SUCCESS", "EXECUTOR SUCCESS", "MCP_TOOL query_orders SUCCESS", "EXECUTOR SUCCESS", "HUMAN_APPROVAL issue_order_refund SUSPENDED"]);
    expect(waiting).toMatchObject({ status: "AWAITING_APPROVAL", steps: 3, tokens: 3300, busy: false, pending: { name: "issue_order_refund", args: refund, step: 4 } });
    expect(await order(id)).toEqual({ status: "DELIVERED", refunded: "0.00" });

    expect(await answerCall(owner, id, { callId, decision: "APPROVE" })).toBe(id);
    expect(await resume()).toBe(true);
    const done = await view(id);
    expect(done).toMatchObject({ status: "COMPLETED", finalOutput: "ORD-882 was refunded: $120.", steps: 5, pending: null });
    expect(kinds(done.trace).slice(5)).toEqual(["HUMAN_APPROVAL issue_order_refund SUCCESS", "MCP_TOOL issue_order_refund SUCCESS", "EXECUTOR SUCCESS", "VERIFIER SUCCESS"]);
    expect(done.trace[6]).toMatchObject({ parentStep: 3, inputPayload: refund });
    expect(await order(id)).toEqual({ status: "REFUNDED", refunded: "120.00" });
    expect(done.changes).toEqual([{ id: expect.any(Number), text: "ORD-882: refunded $0.00 → $120.00, delivered → refunded", stepIndex: 6 }]);
    // The planner and the verifier have no tools, the executor has those of the team, and all of them know the date.
    expect(model.asked.map((a) => a.tools.length)).toEqual([0, 6, 6, 6, 0]);
    expect(model.asked.every((a) => a.system.includes(`Today is ${new Date().toISOString().slice(0, 10)}`))).toBe(true);
    expect(model.asked[4]!.prompt).toContain("refunded_total_usd");
  });

  test("keeps totals that are the sum of its steps, and a checkpoint at each", async () => {
    const { id, callId, resume } = await held([{ say: "Done." }, PASS]);
    await answerCall(owner, id, { callId, decision: "APPROVE" });
    await resume();
    const [run] = await asServer((tx) => tx.select().from(agentRuns).where(eq(agentRuns.id, id)));
    const steps = await asServer((tx) => tx.select().from(traceSpans).where(eq(traceSpans.runId, id)).orderBy(asc(traceSpans.stepIndex)));
    expect(steps.map((s) => s.stepIndex)).toEqual(steps.map((_, i) => i));
    expect(run!.totalTokens).toBe(steps.reduce((n, s) => n + s.tokensIn + s.tokensOut, 0));
    expect(run!.totalCostUsd).toBeCloseTo(steps.reduce((n, s) => n + s.costUsd, 0), 6);
    expect(run!.totalDurationMs).toBe(steps.filter((s) => s.agentRole !== "HUMAN_APPROVAL").reduce((n, s) => n + s.durationMs, 0));
    expect(steps.at(-1)!.messagesCheckpoint).toEqual(run!.messagesSnapshot);
    expect(run).toMatchObject({ leaseId: null, leaseUntil: null, outsideCall: null });
  });

  test("tells about each step as it is saved", async () => {
    const events: EngineEvent[] = [];
    const id = await start(owner, "refund-leakage-analyst");
    await drive(owner, id, { source: actor([{ call: ["query_orders", { status: "REFUNDED" }] }, { say: "Six refunds." }]).source, onEvent: (e) => events.push(e) });
    expect(events.map((e) => (e.type === "doing" ? `doing ${e.what}` : `step ${e.step?.agentRole ?? "none"}: ${e.run.status}`))).toEqual([
      "doing EXECUTOR", "step EXECUTOR: RUNNING", "doing TOOL", "step MCP_TOOL: RUNNING", "doing EXECUTOR", "step EXECUTOR: RUNNING", "step none: COMPLETED",
    ]);
    // One agent, so no plan and no check.
    expect((await view(id)).steps).toBe(2);
  });
});

test("a used-up daily limit is no reason to wait, and the second model steps in", async () => {
  const id = await start();
  const model = actor([{ quota: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }, PLAN, { say: "Done." }, PASS]);
  await drive(owner, id, { source: model.source });
  expect((await view(id)).status).toBe("COMPLETED");
  expect(new Set(model.asked.slice(0, 2).map((a) => a.modelId)).size).toBe(2);
});

test("line breaks that a model escaped twice are line breaks again, but only in letters", async () => {
  const id = await start();
  await drive(owner, id, { source: actor([PLAN, { call: ["draft_internal_note", { subject: "a\\nb", body: "Hi,\\n\\nBye" }] }, { say: "Saved." }, PASS]).source });
  expect((await view(id)).trace.find((s) => s.toolName === "draft_internal_note")!.inputPayload).toEqual({ subject: "a\\nb", body: "Hi,\n\nBye" });
});

describe("a person's answer", () => {
  test("with other arguments runs the changed call, and the agent is told", async () => {
    const { id, callId, model, resume } = await held([{ say: "Half was refunded." }, PASS]);
    await answerCall(owner, id, { callId, decision: "EDIT_ARGS", args: { ...refund, amount_usd: 60 } });
    await resume();
    expect(await order(id)).toEqual({ status: "DELIVERED", refunded: "60.00" });
    const { trace } = await view(id);
    expect(trace[5]).toMatchObject({ status: "SUCCESS", inputPayload: { args: { amount_usd: 120 } }, outputPayload: { decision: "EDIT_ARGS", args: { amount_usd: 60 } } });
    expect(trace[6]!.inputPayload).toMatchObject({ amount_usd: 60 });
    expect(model.asked[3]!.prompt).toContain("[Decision] issue_order_refund was approved with other arguments");
  });

  test("with a no goes back as a reason, and nothing is paid", async () => {
    const { id, callId, model, resume } = await held([{ say: "I offered store credit instead." }, PASS]);
    await answerCall(owner, id, { callId, decision: "REJECT", feedback: "Ask for a photo first." });
    await resume();
    expect(await order(id)).toEqual({ status: "DELIVERED", refunded: "0.00" });
    expect(kinds((await view(id)).trace).slice(5)).toEqual(["HUMAN_APPROVAL issue_order_refund REJECTED", "EXECUTOR SUCCESS", "VERIFIER SUCCESS"]);
    expect(model.asked[3]!.prompt).toContain("Ask for a photo first.");
    expect(model.asked[4]!.prompt).toContain("NOT carried out");
  });

  test("counts once, and only for the call it was given for", async () => {
    const { id, callId } = await held();
    expect(await answerCall(owner, id, { callId: "call_99", decision: "APPROVE" }).catch((e) => e.code)).toBe("NOT_WAITING");
    const both = await Promise.allSettled([1, 2, 3].map(() => answerCall(owner, id, { callId, decision: "APPROVE" })));
    expect(both.map((r) => (r.status === "fulfilled" ? "yes" : r.reason.code)).sort()).toEqual(["NOT_WAITING", "NOT_WAITING", "yes"]);
    expect((await view(id)).trace.filter((s) => s.agentRole === "HUMAN_APPROVAL")).toHaveLength(2);
  });

  test("is checked like the model's own arguments", async () => {
    const { id, callId } = await held();
    const wrong = await answerCall(owner, id, { callId, decision: "EDIT_ARGS", args: { ...refund, amount_usd: -5 } }).catch((e) => e);
    expect(wrong).toMatchObject({ code: "INVALID_ARGUMENTS", extra: { fields: { amount_usd: expect.any(String) } } });
    expect((await view(id)).status).toBe("AWAITING_APPROVAL");
    // A form saved without a change is a plain yes.
    await answerCall(owner, id, { callId, decision: "EDIT_ARGS", args: { reason: refund.reason, amount_usd: 120, order_id: "ORD-882" } });
    expect((await view(id)).trace.at(-1)!.outputPayload).toEqual({ decision: "APPROVE" });
  });

  test("cannot come from somebody else", async () => {
    const { id, callId } = await held();
    expect(await answerCall(await signUp(), id, { callId, decision: "APPROVE" }).catch((e) => e.code)).toBe("NOT_FOUND");
    expect(await drive(await signUp(), id, { source: actor([]).source })).toBe(false);
  });

  test("on a sample goes on in the visitor's own copy", async () => {
    const visitor = { id: demo, session: "v1" };
    const sample = stableId(`demo-run:${demo}:refund-waiting`);
    const before = await view(sample, visitor);
    const id = await answerCall(visitor, sample, { callId: before.pending!.id, decision: "APPROVE" });
    expect(id).not.toBe(sample);
    await drive(visitor, id, { source: actor([{ say: "Refunded." }, PASS]).source });
    expect(await view(id, visitor)).toMatchObject({ status: "COMPLETED", isSample: false, parentRunId: sample });
    expect(await order(id)).toEqual({ status: "REFUNDED", refunded: "120.00" });
    expect(await view(sample, visitor)).toEqual({ ...before, family: [expect.objectContaining({ id: sample }), expect.objectContaining({ id, forkedFromStep: 6 })] });
    expect(await order(sample)).toEqual({ status: "DELIVERED", refunded: "0.00" });
    // What earlier sample runs did came along, and the next visitor sees none of it.
    expect(await order(id, "ORD-871")).toEqual({ status: "REFUNDED", refunded: "89.00" });
    expect(await viewRun({ id: demo, session: "v2" }, id)).toBeNull();
  });
});

describe("the guards", () => {
  test("a loop ends at the third identical call, which does not run", async () => {
    const id = await start();
    const search: Line = { call: ["query_orders", { order_id: "ORD-999" }] };
    await drive(owner, id, { source: actor([PLAN, search, search, search]).source });
    const run = await view(id);
    expect(run).toMatchObject({ status: "LOOP_DETECTED", stopReason: expect.stringContaining("three times in a row") });
    expect(kinds(run.trace.filter((s) => s.agentRole === "MCP_TOOL"))).toEqual(["MCP_TOOL query_orders SUCCESS", "MCP_TOOL query_orders SUCCESS", "MCP_TOOL query_orders ERROR"]);
  });

  test("the step limit ends a run that never answers", async () => {
    const id = await start(owner, "refund-leakage-analyst");
    const model = actor(Array.from({ length: 20 }, (_, i): Line => ({ call: ["get_customer_profile", { customer_id: `C-${100 + i}` }] })));
    await drive(owner, id, { source: model.source });
    expect(await view(id)).toMatchObject({ status: "FAILED", steps: 8, stopReason: "The limit of 8 model turns was reached without an answer." });
    expect(model.asked).toHaveLength(8);
  });

  test("the verifier can send an answer back, and the executor corrects it", async () => {
    const id = await start();
    const model = actor([PLAN, { say: "It was $500." }, { verdict: "REVISE", reason: "No tool returned $500." }, { say: "I do not know the amount." }, PASS]);
    await drive(owner, id, { source: model.source });
    expect(await view(id)).toMatchObject({ status: "COMPLETED", finalOutput: "I do not know the amount.", steps: 5 });
    expect(model.asked[3]!.prompt).toContain("No tool returned $500.");
  });

  test("a tool the team does not have is refused, whatever the model was talked into", async () => {
    const id = await start(owner, "refund-leakage-analyst");
    await drive(owner, id, { source: actor([{ call: ["issue_order_refund", refund] }, { call: ["drop_database", {}] }, { say: "I cannot do that." }]).source });
    const run = await view(id);
    expect(run.status).toBe("COMPLETED");
    expect(run.trace.filter((s) => s.agentRole === "MCP_TOOL").map((s) => s.outputPayload.error)).toEqual(["This team has no tool issue_order_refund.", "This team has no tool drop_database."]);
    expect(await order(id)).toEqual({ status: "DELIVERED", refunded: "0.00" });
  });

  test("a high-risk call that cannot work is refused without asking a person", async () => {
    const id = await start();
    await drive(owner, id, { source: actor([PLAN, { call: ["issue_order_refund", { ...refund, amount_usd: "all of it" }] }, { call: ["issue_order_refund", '{"broken'] }, { say: "I could not refund it." }, PASS]).source });
    const run = await view(id);
    expect(run.status).toBe("COMPLETED");
    expect(kinds(run.trace.filter((s) => s.agentRole !== "EXECUTOR"))).toEqual(["PLANNER SUCCESS", "MCP_TOOL issue_order_refund ERROR", "MCP_TOOL issue_order_refund ERROR", "VERIFIER SUCCESS"]);
  });

  test("of several calls at once only the first is taken up, and the rest is noted", async () => {
    const id = await start();
    await drive(owner, id, { source: actor([PLAN, { call: ["query_orders", { order_id: "ORD-882" }], also: [["issue_order_refund", refund]] }, { say: "Read." }, PASS]).source });
    const run = await view(id);
    expect(run.trace[1]!.outputPayload).toMatchObject({ alsoAskedFor: ["issue_order_refund"] });
    expect(run.trace.some((s) => s.toolName === "issue_order_refund")).toBe(false);
  });
});

describe("when something breaks", () => {
  test("a busy model gets another try with the second one, at that one's price", async () => {
    const id = await start(owner, "refund-leakage-analyst");
    const model = actor([429, { say: "Nothing to report." }]);
    await drive(owner, id, { source: model.source });
    expect(model.asked.map((a) => a.modelId)).toEqual(["gemini-3.5-flash-lite", "gemini-3.6-flash"]);
    expect((await view(id)).trace).toMatchObject([{ modelId: "gemini-3.6-flash", costUsd: 0.001125 }]);
  });

  test("a model that cannot answer ends the run, without the provider's own words", async () => {
    const id = await start(owner, "refund-leakage-analyst");
    await drive(owner, id, { source: actor([400]).source });
    const run = await view(id);
    expect(run).toMatchObject({ status: "FAILED", steps: 1, trace: [{ status: "ERROR", tokensIn: 0 }] });
    expect(JSON.stringify(run)).not.toContain("secret quota detail");
  });

  test("two workers never share a run", async () => {
    const id = await start(owner, "refund-leakage-analyst");
    let second: Promise<boolean> | undefined;
    const model = actor([{ call: ["query_orders", {}] }, { say: "Done." }], { onTurn: async (turn) => { if (turn === 0) expect(await (second = drive(owner, id, { source: actor([]).source }))).toBe(false); } });
    expect(await drive(owner, id, { source: model.source })).toBe(true);
    expect(second).toBeDefined();
    expect((await view(id)).status).toBe("COMPLETED");
    expect(await drive(owner, id, { source: actor([]).source })).toBe(false);
  });

  test("a worker that died is replaced, and the old one cannot write any more", async () => {
    const id = await start(owner, "refund-leakage-analyst");
    const model = actor([{ call: ["query_orders", {}] }, { say: "From the slow worker." }], {
      onTurn: async (turn) => {
        if (turn !== 1) return;
        await admin`update traceeval.agent_runs set lease_until = now() - interval '1 second' where id = ${id}`;
        expect(await drive(owner, id, { source: actor([{ say: "From the new worker." }]).source })).toBe(true);
      },
    });
    await drive(owner, id, { source: model.source });
    const run = await view(id);
    expect(run).toMatchObject({ status: "COMPLETED", finalOutput: "From the new worker." });
    // The step from before was kept, not done again.
    expect(kinds(run.trace)).toEqual(["EXECUTOR SUCCESS", "MCP_TOOL query_orders SUCCESS", "EXECUTOR SUCCESS"]);
  });

  test("time runs out, and the next request goes on", async () => {
    const id = await start(owner, "refund-leakage-analyst");
    await drive(owner, id, { source: actor([]).source, budgetMs: 0 });
    expect(await view(id)).toMatchObject({ status: "RUNNING", busy: false, steps: 0 });
    await drive(owner, id, { source: actor([{ say: "Done." }]).source });
    expect((await view(id)).status).toBe("COMPLETED");
  });

  test("an approval after a month fits its column", async () => {
    const { id, callId } = await held();
    await admin`alter table traceeval.trace_spans disable trigger immutable`;
    await admin`update traceeval.trace_spans set created_at = now() - interval '40 days' where run_id = ${id}`;
    await admin`alter table traceeval.trace_spans enable trigger immutable`;
    await answerCall(owner, id, { callId, decision: "APPROVE" });
    expect((await view(id)).trace.at(-1)!.durationMs).toBe(2_147_483_647);
  });
});

describe("a tool on another server", () => {
  const register = (risk: string, name = "lookup_invoice") => asUser(owner, (tx) => tx.execute(sql`
    insert into traceeval.mcp_tools (owner_id, server_name, tool_name, description, risk_level, input_schema, endpoint_url) values (${owner}, 'mine', ${name}, 'x', ${risk}, '{"type":"object"}', 'https://mcp.example.com/mcp')
    on conflict (owner_id, session_key, tool_name) do update set risk_level = excluded.risk_level`));
  const withTool = async (risk: string) => {
    await register(risk);
    const id = await start(owner, "refund-leakage-analyst");
    await admin`update traceeval.agent_runs set config_snapshot = jsonb_set(config_snapshot, '{enabledTools}', '["lookup_invoice"]') where id = ${id}`;
    return id;
  };

  test("waits for a person unless its owner lowered the risk", async () => {
    const calls: unknown[] = [];
    const outside = async (_: unknown, args: Record<string, unknown>) => { calls.push(args); return { ok: true as const, data: { paid: true } }; };
    const ask: Line = { call: ["lookup_invoice", { number: 7 }] };
    const high = await withTool("HIGH");
    await drive(owner, high, { source: actor([ask]).source, outside });
    expect([(await view(high)).status, calls.length]).toEqual(["AWAITING_APPROVAL", 0]);
    const low = await withTool("LOW");
    await drive(owner, low, { source: actor([ask, { say: "It is paid." }]).source, outside });
    expect([(await view(low)).status, calls]).toEqual(["COMPLETED", [{ number: 7 }]]);
  });

  test("is not called twice when the first answer was lost", async () => {
    const id = await withTool("LOW");
    let sent = 0;
    const dies = drive(owner, id, { source: actor([{ call: ["lookup_invoice", {}] }]).source, outside: () => { sent++; return new Promise(() => {}); } });
    await expect.poll(() => sent).toBe(1);
    await admin`update traceeval.agent_runs set lease_until = now() - interval '1 second' where id = ${id}`;
    await drive(owner, id, { source: actor([{ say: "I cannot tell whether it is paid." }]).source, outside: async () => { sent++; return { ok: true, data: {} }; } });
    expect(sent).toBe(1);
    expect((await view(id)).trace.find((s) => s.agentRole === "MCP_TOOL")!.outputPayload.error).toContain("may have run");
    void dies;
  });
});
