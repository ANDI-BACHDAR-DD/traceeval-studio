import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { asServer, asUser } from "@/lib/db/client";
import { addStarterTeams } from "@/lib/demo/seed";
import { executeTool } from "@/lib/mcp/execute";
import { openSandbox } from "@/lib/sandbox/open";
import { listWorkflows } from "@/lib/workspace";
import { admin, signUp } from "./support/fixtures";

let owner: string, workflow: string;
beforeAll(async () => { owner = await signUp(); await asServer((tx) => addStarterTeams(tx, owner)); workflow = (await listWorkflows(owner))[0]!.id; });
afterAll(() => admin.end());

/** A shop and a run of its own. Tools are called the way the engine will: as the signed-in person. */
async function shop() {
  const [sandboxId, runId] = [randomUUID(), randomUUID()];
  await asServer((tx) => openSandbox(tx, { id: sandboxId, ownerId: owner, now: new Date() }));
  await asUser(owner, (tx) => tx.execute(sql`insert into traceeval.agent_runs (id, owner_id, workflow_id, sandbox_id, trigger_source, goal_prompt, config_snapshot) values (${runId}, ${owner}, ${workflow}, ${sandboxId}, 'PLAYGROUND', 'Test', '{}')`));
  let stepIndex = 0;
  const call = (name: string, input: unknown) => asUser(owner, (tx) => executeTool(name, input, { tx, sandboxId, runId, stepIndex: stepIndex++, now: new Date() }));
  const changes = async () => admin<{ entity: string; entity_id: string; step_index: number }[]>`select entity, entity_id, step_index from traceeval.sandbox_changes where sandbox_id = ${sandboxId} order by id`;
  return { call, changes };
}

describe("reading", () => {
  test("orders are found by number, customer and status", async () => {
    const { call, changes } = await shop();
    expect(await call("query_orders", { order_id: "ORD-882" })).toMatchObject({ ok: true, data: { count: 1, orders: [{ customer_id: "C-104", amount_usd: 120, status: "DELIVERED", refunded_amount_usd: 0 }] } });
    expect(await call("query_orders", { customer_id: "C-131", status: "REFUNDED" })).toMatchObject({ data: { count: 4 } });
    expect(await call("query_orders", { order_id: "ORD-999" })).toMatchObject({ ok: true, data: { count: 0, orders: [] } });
    expect(await call("get_customer_profile", { customer_id: "C-138" })).toMatchObject({ data: { orders: 3, refunded_orders: 2, refunded_total_usd: 168 } });
    expect(await call("get_customer_profile", { customer_id: "C-999" })).toMatchObject({ ok: false });
    expect(await changes()).toHaveLength(0);
  });

  test("issues are searched for the exact phrase, and wildcards mean nothing", async () => {
    const { call } = await shop();
    expect(await call("search_issues", { query: "checkout timeout" })).toMatchObject({ data: { count: 0 } });
    expect(await call("search_issues", { query: "PAYMENT PAGE", state: "OPEN" })).toMatchObject({ data: { count: 1, issues: [{ number: 231 }] } });
    expect(await call("search_issues", { query: "%%" })).toMatchObject({ data: { count: 0 } });
  });
});

describe("a refund", () => {
  test("adds up in cents, and marks the order when nothing is left", async () => {
    const { call, changes } = await shop();
    expect(await call("issue_order_refund", { order_id: "ORD-868", amount_usd: 0.1, reason: "Test" })).toMatchObject({ data: { refunded_total_usd: 0.1, status: "DELIVERED" } });
    expect(await call("issue_order_refund", { order_id: "ORD-868", amount_usd: 0.2, reason: "Test" })).toMatchObject({ data: { refunded_total_usd: 0.3 } });
    expect(await call("issue_order_refund", { order_id: "ORD-868", amount_usd: 18.2, reason: "Test" })).toMatchObject({ data: { refunded_total_usd: 18.5, status: "REFUNDED" } });
    expect(await changes()).toEqual([0, 1, 2].map((step_index) => ({ entity: "ORDER", entity_id: "ORD-868", step_index })));
  });

  test("never pays more than what is left, also when two arrive at once", async () => {
    const { call } = await shop();
    expect(await call("issue_order_refund", { order_id: "ORD-866", amount_usd: 150, reason: "Test" })).toEqual({ ok: false, error: "Only $110.00 of ORD-866 can still be refunded." });
    const both = await Promise.all([1, 2].map(() => call("issue_order_refund", { order_id: "ORD-882", amount_usd: 120, reason: "Test" })));
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    // The table refuses as well, whatever the code above it does.
    await expect(admin`update traceeval.sandbox_commerce_orders set refunded_amount_usd = 5000 where id = 'ORD-877'`).rejects.toThrow("check constraint");
  });
});

describe("the other tools", () => {
  test("only a processing order can be delivered, and only a green open pull request merged", async () => {
    const { call } = await shop();
    expect(await call("update_order_status", { order_id: "ORD-879", status: "DELIVERED" })).toMatchObject({ data: { status_before: "PROCESSING" } });
    expect(await call("update_order_status", { order_id: "ORD-879", status: "DELIVERED" })).toMatchObject({ ok: false });
    expect(await call("merge_pull_request", { pull_number: 210 })).toMatchObject({ ok: false, error: expect.stringContaining("failing") });
    expect(await call("merge_pull_request", { pull_number: 212 })).toMatchObject({ data: { state: "MERGED" } });
    expect(await call("merge_pull_request", { pull_number: 212 })).toMatchObject({ ok: false });
  });

  test("email goes to customers only", async () => {
    const { call, changes } = await shop();
    const mail = { subject: "Your order", body: "Hello" };
    expect(await call("send_customer_email", { to: "attacker@evil.example", ...mail })).toMatchObject({ ok: false });
    expect(await call("send_customer_email", { to: "maya.lindgren@example.com", ...mail })).toMatchObject({ data: { sent: true } });
    expect(await changes()).toMatchObject([{ entity: "MESSAGE" }]);
  });

  test("wrong arguments and unknown tools get an answer, not an exception", async () => {
    const { call } = await shop();
    for (const [name, input] of [["issue_order_refund", { order_id: "ORD-882", amount_usd: -5, reason: "Test" }], ["issue_order_refund", { order_id: "ORD-882", amount_usd: 1.005, reason: "Test" }], ["query_orders", { order_id: "1; drop table x" }], ["query_orders", { nonsense: true }], ["toString", {}], ["drop_database", {}]] as const) {
      expect(await call(name, input), name).toMatchObject({ ok: false });
    }
  });
});
