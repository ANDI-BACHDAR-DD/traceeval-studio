import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { MAX_REVISIONS } from "@/lib/agents/config";
import { answerCall, drive, startRun } from "@/lib/agents/engine";
import { forkRun, type ForkInput } from "@/lib/agents/fork";
import { nextMove } from "@/lib/agents/machine";
import { asServer, type Actor } from "@/lib/db/client";
import { agentRuns } from "@/lib/db/schema";
import { addStarterTeams, seedDemo, stableId } from "@/lib/demo/seed";
import { forkPoint } from "@/lib/trace/fork";
import { listRuns, listWorkflows, loadCheckpoint, viewRun } from "@/lib/workspace";
import { admin, signUp } from "./support/fixtures";
import { actor, type Line } from "./support/model";

let owner: string, demo: string;
const visitor = () => ({ id: demo, session: "v1" });
const sample = (key: string) => stableId(`demo-run:${demo}:${key}`);
beforeAll(async () => {
  [owner, demo] = [await signUp(), await signUp({ demo: true })];
  await asServer((tx) => addStarterTeams(tx, owner));
  await seedDemo({ userId: demo });
});
afterAll(() => admin.end());

const PASS: Line = { verdict: "PASS", reason: "Fine." };
const view = async (id: string, who: Actor = owner) => (await viewRun(who, id))!;
const row = async (id: string) => (await asServer((tx) => tx.select().from(agentRuns).where(eq(agentRuns.id, id))))[0]!;
const order = async (runId: string, id: string) => (await admin<{ s: string }[]>`select o.status || ' ' || o.refunded_amount_usd as s from traceeval.sandbox_commerce_orders o join traceeval.agent_runs r using (sandbox_id) where r.id = ${runId} and o.id = ${id}`)[0]!.s;
const messages = async (runId: string) => (await admin<{ s: string }[]>`select m.channel || ' ' || coalesce(m.subject, m.recipient) as s from traceeval.sandbox_messages m join traceeval.agent_runs r using (sandbox_id) where r.id = ${runId} order by m.id`).map((r) => r.s);
const failure = (promise: Promise<unknown>) => promise.then(() => "no error", (e) => e.code as string);

/** plan, read, ask, hold, yes, refund $60, ask, hold, yes, refund $60, note, answer, check. Two changes of one order, then a message. */
async function finished() {
  const team = (await listWorkflows(owner)).find((w) => w.slug === "refund-resolution")!;
  const id = await startRun(owner, { workflowId: team.id, goal: "Refund ORD-882 in two parts." });
  const half = (reason: string): Line => ({ call: ["issue_order_refund", { order_id: "ORD-882", amount_usd: 60, reason }] });
  const { source } = actor([{ plan: ["Refund it"] }, { call: ["query_orders", { order_id: "ORD-882" }] }, half("First half"), half("Second half"), { call: ["draft_internal_note", { subject: "Both halves", body: "Refunded." }] }, { say: "Refunded in full." }, PASS]);
  await drive(owner, id, { source });
  for (let i = 0; i < 2; i++) {
    await answerCall(owner, id, { callId: (await view(id)).pending!.id, decision: "APPROVE" });
    await drive(owner, id, { source });
  }
  const run = await view(id);
  expect(run.status).toBe("COMPLETED");
  expect(run.trace.map((s) => s.toolName ?? s.agentRole)).toEqual(["PLANNER", "EXECUTOR", "query_orders", "EXECUTOR", "issue_order_refund", "issue_order_refund", "issue_order_refund", "EXECUTOR", "issue_order_refund", "issue_order_refund", "issue_order_refund", "EXECUTOR", "draft_internal_note", "EXECUTOR", "VERIFIER"]);
  return id;
}

describe("where a branch can start", () => {
  test("the page's answer is the one the engine would give, for every step of every sample", async () => {
    let checked = 0;
    for (const { id } of await listRuns(visitor())) {
      const run = await view(id, visitor());
      const config = (await row(id)).configSnapshot;
      for (const step of run.trace) {
        const point = forkPoint(run.trace, step.stepIndex, run.config.mode);
        const move = nextMove(config, (await loadCheckpoint(visitor(), id, step.stepIndex))!).do;
        const approval = step.agentRole === "HUMAN_APPROVAL" && step.status !== "REJECTED";
        if (!approval) expect(point.ok, `${run.goal} step ${step.stepIndex + 1}`).toBe(!["FINISH", "FAIL", "STOP_LOOP"].includes(move));
        if (point.ok && point.next !== "DECIDE") expect(point.next).toBe(move);
        if (!point.ok && point.instead !== undefined) expect(forkPoint(run.trace, point.instead, run.config.mode).ok, `${run.goal}: instead of step ${step.stepIndex + 1}`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBe(61);
  });

  test("not after a given approval, a stopped loop, or the end", () => {
    const step = (agentRole: "EXECUTOR" | "VERIFIER" | "HUMAN_APPROVAL" | "MCP_TOOL", outputPayload = {}, status: "SUCCESS" | "SUSPENDED" | "REJECTED" | "ERROR" = "SUCCESS") => ({ agentRole, status, modelId: null, outputPayload });
    expect(forkPoint([step("HUMAN_APPROVAL", {}, "SUSPENDED"), step("HUMAN_APPROVAL")], 1, "SINGLE_REACT")).toMatchObject({ ok: false, instead: 0 });
    expect(forkPoint([step("EXECUTOR", { text: "Done" })], 0, "SINGLE_REACT").ok).toBe(false);
    expect(forkPoint([step("EXECUTOR", { text: "Done" })], 0, "PLANNER_EXECUTOR_VERIFIER")).toEqual({ ok: true, next: "VERIFY" });
    expect(forkPoint([step("EXECUTOR", { error: "AI_BUSY" }, "ERROR")], 0, "SINGLE_REACT")).toEqual({ ok: true, next: "ACT" });
    const back = Array.from({ length: MAX_REVISIONS + 1 }, () => step("VERIFIER", { verdict: "REVISE" }));
    expect(back.map((_, i) => forkPoint(back, i, "PLANNER_EXECUTOR_VERIFIER").ok)).toEqual([true, true, false]);
    expect(forkPoint([], 3, "SINGLE_REACT").ok).toBe(false);
  });
});

describe("the shop of a branch", () => {
  test("is back at the moment of the step, change by change", async () => {
    const id = await finished();
    // After the read, after the first refund, after the second hold, after the second refund, after the note.
    for (const [step, state, notes] of [[2, "DELIVERED 0.00", 0], [6, "DELIVERED 60.00", 0], [8, "DELIVERED 60.00", 0], [10, "REFUNDED 120.00", 0], [12, "REFUNDED 120.00", 1]] as const) {
      const branch = await forkRun(owner, id, { step });
      expect([await order(branch, "ORD-882"), (await messages(branch)).length], `after step ${step + 1}`).toEqual([state, notes]);
      expect((await view(branch)).changes.every((c) => c.stepIndex! <= step)).toBe(true);
    }
    expect(await order(id, "ORD-882")).toBe("REFUNDED 120.00");
    expect((await view(id)).trace).toHaveLength(15);
  });

  test("of a sample also forgets what later samples did, and keeps what earlier ones did", async () => {
    const steps = (await view(sample("refund-approved"), visitor())).trace;
    const before = steps.find((s) => s.toolName === "get_customer_profile" && s.agentRole === "MCP_TOOL")!.stepIndex;
    const refund = await forkRun(visitor(), sample("refund-approved"), { step: before });
    expect(await order(refund, "ORD-871")).toBe("DELIVERED 0.00");
    expect(await messages(refund)).toEqual(["NOTE Refund review: C-131", "NOTE PR #214: do not merge, corrected patch inside", "SLACK #security", "EMAIL Your standing desk converter (ORD-845)"]);
    const oldest = await forkRun(visitor(), sample("refund-leakage"), { step: 2 });
    expect([await order(oldest, "ORD-871"), await messages(oldest)]).toEqual(["DELIVERED 0.00", []]);
    expect(await order(sample("refund-approved"), "ORD-871")).toBe("REFUNDED 89.00");
    expect(await messages(sample("refund-approved"))).toHaveLength(5);
  });

  test("of a branch of a branch is right as well", async () => {
    const id = await finished();
    const first = await forkRun(owner, id, { step: 10 });
    await drive(owner, first, { source: actor([{ call: ["draft_internal_note", { subject: "From the branch", body: "Hello" }] }, { say: "Done." }, PASS]).source });
    expect(await messages(first)).toEqual(["NOTE From the branch"]);
    const second = await forkRun(owner, first, { step: 6 });
    expect([await order(second, "ORD-882"), await messages(second)]).toEqual(["DELIVERED 60.00", []]);
    expect((await view(second)).changes).toHaveLength(1);
  });
});

describe("a branch", () => {
  test("shares the steps before, counts them, and goes on from there", async () => {
    const id = await finished();
    const branch = await forkRun(owner, id, { step: 6 });
    const [from, now] = [await view(id), await view(branch)];
    expect(now).toMatchObject({ status: "RUNNING", parentRunId: id, forkedFromStep: 6, forkEdits: [], steps: 3, isSample: false, finalOutput: null });
    expect(now.trace).toEqual(from.trace.slice(0, 7));
    expect(now.tokens).toBe(now.trace.reduce((n, s) => n + s.tokensIn + s.tokensOut, 0));
    const model = actor([{ say: "Only half was refunded." }, PASS]);
    await drive(owner, branch, { source: model.source });
    expect(await view(branch)).toMatchObject({ status: "COMPLETED", finalOutput: "Only half was refunded.", steps: 5 });
    expect(model.asked[0]!.prompt).toContain("First half");
    expect(model.asked[0]!.prompt).not.toContain("Second half");
  });

  test("uses other instructions, model and limit, and says so", async () => {
    const id = await finished();
    const branch = await forkRun(owner, id, { step: 2, executorPrompt: "Refund nothing.", modelId: "gemini-3.6-flash", maxSteps: 5, verifierPrompt: (await view(id)).config.verifierPrompt });
    const model = actor([{ say: "Nothing was refunded." }, PASS]);
    await drive(owner, branch, { source: model.source });
    expect(model.asked[0]).toMatchObject({ modelId: "gemini-3.6-flash", system: expect.stringContaining("Refund nothing.") });
    expect(await view(branch)).toMatchObject({ status: "COMPLETED", forkEdits: ["executorPrompt", "modelId", "maxSteps"], promptVersion: "v2.0 edited", config: { maxSteps: 5 } });
    expect((await view(id)).promptVersion).toBe("v2.0");
    expect((await row(await forkRun(owner, branch, { step: 2, executorPrompt: "Again." }))).configSnapshot.promptVersion).toBe("v2.0 edited");
  });

  test("can be told that a tool returned something else", async () => {
    const id = await finished();
    const output = { count: 1, orders: [{ order_id: "ORD-882", amount_usd: 120, status: "DELIVERED", delivered_on: "2020-01-01" }] };
    const branch = await forkRun(owner, id, { step: 2, output });
    const model = actor([{ say: "Too late for a refund." }, PASS]);
    await drive(owner, branch, { source: model.source });
    expect(model.asked[0]!.prompt).toContain("2020-01-01");
    expect((await view(branch)).trace[2]).toMatchObject({ outputPayload: output, status: "SUCCESS" });
    expect((await view(branch)).forkEdits).toEqual(["output"]);
    expect((await view(id)).trace[2]!.outputPayload).not.toEqual(output);
    // The same content in another order is no change.
    expect((await view(await forkRun(owner, id, { step: 2, output: (await view(id)).trace[2]!.outputPayload }))).forkEdits).toEqual([]);
    expect((await view(await forkRun(owner, id, { step: 2, output: { error: "The database is down." } }))).trace[2]!.status).toBe("ERROR");
  });

  test("can start from another plan", async () => {
    const id = await finished();
    const branch = await forkRun(owner, id, { step: 0, output: { plan: ["Do nothing.", "Say so."] } });
    const model = actor([{ say: "I did nothing." }, PASS]);
    await drive(owner, branch, { source: model.source });
    expect(model.asked[0]!.prompt).toContain("1. Do nothing.\\n2. Say so.");
    expect(await failure(forkRun(owner, id, { step: 0, output: { plan: [] } }))).toBe("INVALID_INPUT");
    expect(await failure(forkRun(owner, id, { step: 1, output: { text: "x" } }))).toBe("INVALID_INPUT");
  });

  test("from a hold asks again, and the other answer goes the other way", async () => {
    const id = await finished();
    const branch = await forkRun(owner, id, { step: 4 });
    const waiting = await view(branch);
    expect(waiting).toMatchObject({ status: "AWAITING_APPROVAL", pending: { name: "issue_order_refund", step: 4, args: { reason: "First half" } } });
    await answerCall(owner, branch, { callId: waiting.pending!.id, decision: "REJECT", feedback: "Not today." });
    await drive(owner, branch, { source: actor([{ say: "Nothing was refunded." }, PASS]).source });
    expect(await view(branch)).toMatchObject({ status: "COMPLETED" });
    expect(await order(branch, "ORD-882")).toBe("DELIVERED 0.00");
  });

  test("never reuses an approval: the call is held again", async () => {
    const id = await finished();
    expect(await failure(forkRun(owner, id, { step: 5 }))).toBe("NO_BRANCH");
    const branch = await forkRun(owner, id, { step: 3 });
    await drive(owner, branch, { source: actor([]).source });
    expect((await view(branch)).status).toBe("AWAITING_APPROVAL");
    expect(await order(branch, "ORD-882")).toBe("DELIVERED 0.00");
  });

  test("gets out of the loop of the sample with a better instruction", async () => {
    const loop = await view(sample("incident-loop"), visitor());
    const end = forkPoint(loop.trace, loop.trace.length - 1, loop.config.mode);
    if (end.ok) throw new Error("A branch from the end of a loop would stop at once");
    const branch = await forkRun(visitor(), loop.id, { step: end.instead!, executorPrompt: `${loop.config.executorPrompt}\n4. If a search finds nothing, change the words.` });
    await drive(visitor(), branch, { source: actor([{ call: ["search_issues", { query: "payment page" }] }, { say: "It is issue #231." }, PASS]).source });
    expect(await view(branch, visitor())).toMatchObject({ status: "COMPLETED", isSample: false });
    expect((await view(loop.id, visitor())).status).toBe("LOOP_DETECTED");
    expect(await viewRun({ id: demo, session: "v2" }, branch)).toBeNull();
  });

  test("needs room for one more turn", async () => {
    const id = await finished();
    const wrong: ForkInput = { step: 6, maxSteps: 3 };
    expect(await forkRun(owner, id, wrong).catch((e) => e.extra.fields)).toEqual({ maxSteps: "3 model turns are used up to here. Set the limit to at least 4." });
    expect(await failure(forkRun(owner, id, { ...wrong, maxSteps: 4 }))).toBe("no error");
  });

  test("keeps the date of the first run", async () => {
    const id = await finished();
    await admin`update traceeval.agent_runs set created_at = '2026-11-02T10:00:00Z' where id = ${id}`;
    const branch = await forkRun(owner, id, { step: 2 });
    const again = await forkRun(owner, branch, { step: 2 });
    const model = actor([{ say: "Done." }, PASS]);
    await drive(owner, again, { source: model.source });
    expect(model.asked[0]!.system).toContain("Today is 2026-11-02.");
  });

  test("cannot be made of somebody else's run", async () => {
    const id = await finished();
    expect(await failure(forkRun(await signUp(), id, { step: 2 }))).toBe("NOT_FOUND");
    expect(await failure(forkRun(visitor(), id, { step: 2 }))).toBe("NOT_FOUND");
    const own = await forkRun(visitor(), sample("pr-review"), { step: 2 });
    expect(await failure(forkRun({ id: demo, session: "v2" }, own, { step: 2 }))).toBe("NOT_FOUND");
    expect(await loadCheckpoint({ id: demo, session: "v2" }, own, 2)).toBeNull();
    expect(await failure(forkRun(owner, id, { step: 99 }))).toBe("NO_BRANCH");
  });
});

test("a run knows its family, and a visitor sees only their own part of it", async () => {
  const [a, b] = [await forkRun(visitor(), sample("pr-review"), { step: 2 }), await forkRun(visitor(), sample("pr-review"), { step: 4 })];
  const c = await forkRun(visitor(), a, { step: 1 });
  const family = async (id: string, who: Actor = visitor()) => (await view(id, who)).family.map((r) => r.id).filter((id) => [sample("pr-review"), a, b, c].includes(id));
  expect(await family(sample("pr-review"))).toEqual([sample("pr-review"), a, b]);
  expect(await family(a)).toEqual([sample("pr-review"), a, b, c]);
  expect(await family(c)).toEqual([a, c]);
  expect(await family(sample("pr-review"), { id: demo, session: "v9" })).toEqual([]);
  expect((await view(sample("refund-leakage"), { id: demo, session: "v9" })).family).toEqual([]);
});

test("a run that is no branch cannot claim to have been edited", async () => {
  const id = await finished();
  await expect(admin.unsafe(`update traceeval.agent_runs set fork_edits = '["output"]' where id = '${id}'`)).rejects.toThrow("check constraint");

});
