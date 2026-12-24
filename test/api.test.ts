import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { asServer, asUser, type Actor } from "@/lib/db/client";
import { apiKeys } from "@/lib/db/schema";
import { addStarterTeams, seedDemo } from "@/lib/demo/seed";
import { answerCall } from "@/lib/agents/engine";
import type { InvokeResult } from "@/lib/invoke";
import { createKey, revokeKey } from "@/lib/keys";
import { snippets } from "@/lib/snippets";
import { listKeys, listWorkflows, viewRun } from "@/lib/workspace";
import { admin, DENIED, failsWith, signUp } from "./support/fixtures";
import { actor, type Line } from "./support/model";

const model = vi.hoisted(() => ({ source: undefined as unknown }));
const later = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("@/lib/agents/gemini", () => ({ gemini: (id: string) => (model.source as (id: string) => unknown)(id), requireAi: () => {}, aiReady: () => true, AI_OFF: "" }));
vi.mock("next/server", () => ({ after: (work: () => Promise<unknown>) => { later.push(work()); } }));
// The routes import the mocks, so they come after them.
const { POST: invoke } = await import("@/app/api/v1/invoke/[agentSlug]/route");
const { GET: status } = await import("@/app/api/v1/runs/[runId]/route");

let owner: string, stranger: string, demo: string, key: string;
beforeAll(async () => {
  [owner, stranger, demo] = [await signUp(), await signUp(), await signUp({ demo: true })];
  await asServer((tx) => addStarterTeams(tx, owner));
  await asServer((tx) => addStarterTeams(tx, stranger));
  await seedDemo({ userId: demo });
  key = await createKey(owner, "backend");
});
afterAll(() => admin.end());

const PLAN: Line = { plan: ["Refund it"] };
const PASS: Line = { verdict: "PASS", reason: "Fine." };
const refund: Line = { call: ["issue_order_refund", { order_id: "ORD-882", amount_usd: 120, reason: "Damaged" }] };
const play = (script: Line[]) => { const played = actor(script); model.source = played.source; return played; };
type Extra = { key?: string | null; headers?: Record<string, string> };
const call = async (body: unknown, { key: k = key, headers = {} }: Extra = {}, slug = "refund-resolution") => {
  const response = await invoke(new Request(`https://x.test/api/v1/invoke/${slug}`, { method: "POST", headers: { ...(k && { Authorization: `Bearer ${k}` }), ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }), { params: Promise.resolve({ agentSlug: slug }) });
  return { status: response.status, headers: response.headers, body: (await response.json()) as InvokeResult & { error?: { code: string; message: string } } };
};
const look = async (id: string, k = key) => {
  const response = await status(new Request(`https://x.test/api/v1/runs/${id}`, { headers: { Authorization: `Bearer ${k}` } }), { params: Promise.resolve({ runId: id }) });
  return { status: response.status, body: (await response.json()) as InvokeResult };
};

describe("the invoke endpoint", () => {
  test("returns the answer, the trace and the cost", async () => {
    play([PLAN, { call: ["query_orders", { order_id: "ORD-882" }] }, { say: "ORD-882 was delivered." }, PASS]);
    const { status, body } = await call({ input: "Where is ORD-882?", version: "v2.0" });
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: "COMPLETED", output: "ORD-882 was delivered.", stop_reason: null, pending_approval: null, agent: { slug: "refund-resolution", version: "v2.0" }, usage: { model_turns: 4, tokens: 4400 } });
    expect(body.usage.cost_usd).toBeGreaterThan(0);
    expect(body.trace_url).toBe(`https://traceeval.test/dashboard/traces/${body.trace_id}`);
    expect((await viewRun(owner, body.trace_id))!.trigger).toBe("API_WEBHOOK");
    expect((await listKeys(owner))[0]!.lastUsedAt).not.toBeNull();
  });

  test("a key is not an approval: a high-risk call waits for a person", async () => {
    play([PLAN, refund, { say: "Refunded." }, PASS]);
    const { status, body } = await call({ input: "Refund ORD-882." });
    expect([status, body.status, body.output]).toEqual([202, "AWAITING_APPROVAL", null]);
    expect(body.pending_approval).toMatchObject({ tool: "issue_order_refund", arguments: { order_id: "ORD-882", amount_usd: 120 }, approve_url: body.trace_url });
    expect((await look(body.trace_id)).status).toBe(202);
    // The person says yes in the app and closes the tab. Asking for the run is what carries it on.
    await answerCall(owner, body.trace_id, { callId: (await viewRun(owner, body.trace_id))!.pending!.id, decision: "APPROVE" });
    expect((await look(body.trace_id)).body.status).toBe("RUNNING");
    await Promise.all(later.splice(0));
    const done = await look(body.trace_id);
    expect([done.status, done.body.status, done.body.output]).toEqual([200, "COMPLETED", "Refunded."]);
  });

  test("the same request sent twice starts one run", async () => {
    const played = play([PLAN, { say: "Done." }, PASS]);
    const headers = { "Idempotency-Key": "order-882-refund" };
    const [a, b] = await Promise.all([call({ input: "Check ORD-882." }, { headers }), call({ input: "Check ORD-882." }, { headers })]);
    expect(a.body.trace_id).toBe(b.body.trace_id);
    expect((await call({ input: "Check ORD-882." }, { headers })).body).toMatchObject({ trace_id: a.body.trace_id, status: "COMPLETED" });
    expect(played.asked).toHaveLength(3);
    const other = await call({ input: "Something else." }, { headers });
    expect([other.status, other.body.error!.code]).toEqual([422, "IDEMPOTENCY_KEY_REUSED"]);
    // Another key may use the same words.
    play([PLAN, { say: "Done." }, PASS]);
    expect((await call({ input: "Check ORD-882." }, { headers, key: await createKey(owner, "second") })).body.trace_id).not.toBe(a.body.trace_id);
  });

  test("says what is wrong with a request", async () => {
    const code = async (...args: Parameters<typeof call>) => { const r = await call(...args); return [r.status, r.body.error?.code]; };
    expect(await code({ input: "Hello there" }, { key: null })).toEqual([401, "UNAUTHORIZED"]);
    expect(await code({ input: "Hello there" }, { key: "te_live_wrong" })).toEqual([401, "UNAUTHORIZED"]);
    expect((await call({ input: "Hello there" }, { key: null })).headers.get("www-authenticate")).toContain("Bearer");
    expect(await code("{")).toEqual([400, "INVALID_JSON"]);
    expect(await code({})).toEqual([400, "INVALID_INPUT"]);
    expect(await code([])).toEqual([400, "INVALID_INPUT"]);
    expect(await code({ input: "Hi" })).toEqual([400, "INVALID_INPUT"]);
    expect(await code({ input: "Hello there" }, { headers: { "Idempotency-Key": "a b" } })).toEqual([400, "INVALID_INPUT"]);
    expect(await code({ input: "Hello there", version: "v1.0" })).toEqual([409, "VERSION_MISMATCH"]);
    expect(await code({ input: "Hello there" }, {}, "no-such-agent")).toEqual([404, "NOT_FOUND"]);
    expect((await look("not-an-id")).status).toBe(404);
  });

  test("a key opens one workspace only", async () => {
    play([PLAN, { say: "Done." }, PASS]);
    const { body } = await call({ input: "Check ORD-882." });
    const theirs = await createKey(stranger, "theirs");
    expect((await look(body.trace_id, theirs)).status).toBe(404);
    // In the shared demo, a key belongs to one visit.
    const visit = await createKey({ id: demo, session: "v1" }, "demo key");
    const other = await createKey({ id: demo, session: "v2" }, "demo key");
    play([PLAN, { say: "Done." }, PASS]);
    const seen = await call({ input: "Check ORD-882." }, { key: visit });
    expect(seen.status).toBe(200);
    expect((await look(seen.body.trace_id, visit)).status).toBe(200);
    expect((await look(seen.body.trace_id, other)).status).toBe(404);
  });
});

describe("keys", () => {
  test("only the hash is kept, and nobody can read it back", async () => {
    const made = await createKey(owner, "secret");
    expect(made).toMatch(/^te_live_[A-Za-z0-9_-]{43}$/);
    const [row] = await admin<{ t: string }[]>`select k::text as t from traceeval.api_keys k where name = 'secret'`;
    expect(row!.t).not.toContain(made);
    expect(row!.t).toContain(made.slice(0, 13));
    expect(await failsWith(asUser(owner, (tx) => tx.select({ hash: apiKeys.keyHash }).from(apiKeys)))).toBe(DENIED);
    expect(JSON.stringify(await listKeys(owner))).not.toContain("hash");
  });

  test("a revoked key stays revoked", async () => {
    const made = await createKey(owner, "old");
    const id = (await listKeys(owner)).find((k) => k.name === "old")!.id;
    await revokeKey(stranger, id);
    expect((await look("00000000-0000-4000-8000-000000000000", made)).status).toBe(404);
    await revokeKey(owner, id);
    expect((await look("00000000-0000-4000-8000-000000000000", made)).status).toBe(401);
    expect(await asUser(owner, (tx) => tx.update(apiKeys).set({ revokedAt: null }).returning({ id: apiKeys.id })).then((rows) => rows.some((r) => r.id === id), () => false)).toBe(false);
    expect((await look("00000000-0000-4000-8000-000000000000", made)).status).toBe(401);
  });

  test("are private, and ten are enough", async () => {
    const who: Actor = stranger;
    expect((await listKeys(who)).every((k) => k.name === "theirs")).toBe(true);
    for (let i = (await listKeys(who)).length; i < 10; i++) await createKey(who, `key ${i}`);
    await expect(createKey(who, "one more")).rejects.toMatchObject({ code: "TOO_MANY_KEYS" });
  });
});

test("the examples are complete, and a quote in the input does not break the shell", async () => {
  const slug = (await listWorkflows(owner))[0]!.slug;
  const { curl, typescript } = snippets("https://x.test", slug, "v2.0", "It's broken");
  expect(curl).toContain(`'{"input":"It'\\''s broken","version":"v2.0"}'`);
  const ts = await import("typescript");
  const { diagnostics } = ts.default.transpileModule(typescript, { reportDiagnostics: true, compilerOptions: { target: ts.default.ScriptTarget.ES2022, module: ts.default.ModuleKind.ESNext } });
  expect(diagnostics).toEqual([]);
  expect(typescript).toContain(`/api/v1/invoke/${slug}`);
});
