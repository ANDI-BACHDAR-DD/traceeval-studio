import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { asServer, asUser, type Actor } from "@/lib/db/client";
import { agentRuns, agentWorkflows, evalRuns, evalSuites, mcpTools, sandboxChanges, sandboxes, sandboxOrders, traceSpans } from "@/lib/db/schema";
import { addStarterTeams, seedDemo, stableId } from "@/lib/demo/seed";
import { listRuns, listWorkflows, loadRun, loadSandbox } from "@/lib/workspace";
import { admin, DENIED, failsWith, signUp } from "./support/fixtures";

let demo: string, owner: string, stranger: string;
const visit = (session: string) => ({ id: demo, session });
const config = JSON.stringify({ promptVersion: "v1.0" });

/** What the engine does when somebody starts a run: a sandbox of their own, a run, a first step. */
async function startRun(actor: Actor, workflowId: string) {
  const [ownerId, session] = typeof actor === "string" ? [actor, null] : [actor.id, actor.session ?? null];
  const [run, box] = [randomUUID(), randomUUID()];
  await asUser(actor, async (tx) => {
    await tx.execute(sql`insert into traceeval.sandboxes (id, owner_id, session_key) values (${box}, ${ownerId}, ${session})`);
    await tx.execute(sql`insert into traceeval.agent_runs (id, owner_id, session_key, workflow_id, sandbox_id, trigger_source, goal_prompt, config_snapshot) values (${run}, ${ownerId}, ${session}, ${workflowId}, ${box}, 'PLAYGROUND', 'Test', ${config}::text::jsonb)`);
    await tx.execute(addStep(run, 0));
  });
  return { run, box };
}
const addStep = (run: string, step: number) => sql`insert into traceeval.trace_spans (run_id, step_index, agent_role, span_type, status, model_id) values (${run}, ${step}, 'PLANNER', 'REASONING', 'SUCCESS', 'm-1')`;

beforeAll(async () => {
  [demo, owner, stranger] = [await signUp({ demo: true, name: "Demo Operator" }), await signUp(), await signUp()];
  await seedDemo({ userId: demo });
  await asServer((tx) => addStarterTeams(tx, owner));
});
afterAll(() => admin.end());

describe("another person's work", () => {
  test("is invisible, also with queries that forget the owner", async () => {
    const { run } = await startRun(owner, (await listWorkflows(owner))[0]!.id);
    const seen = await asUser(stranger, async (tx) => {
      const counts: number[] = [];
      for (const table of [agentWorkflows, sandboxes, sandboxOrders, agentRuns, traceSpans, sandboxChanges, evalSuites, evalRuns]) counts.push((await tx.select({ n: sql`1` }).from(table)).length);
      return counts;
    });
    expect(seen).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(await loadRun(stranger, run)).toBeNull();
    expect(await loadRun(owner, run)).not.toBeNull();
  });

  test("cannot be changed or added to", async () => {
    const workflow = (await listWorkflows(owner))[0]!.id;
    const { run, box } = await startRun(owner, workflow);
    const as = (query: ReturnType<typeof sql>) => asUser(stranger, (tx) => tx.execute(query));
    expect(await as(sql`update traceeval.agent_workflows set name = 'Mine now' returning id`)).toHaveLength(0);
    expect(await as(sql`update traceeval.sandbox_commerce_orders set status = 'DELIVERED' returning id`)).toHaveLength(0);
    expect(await as(sql`delete from traceeval.agent_runs returning id`)).toHaveLength(0);
    expect(await failsWith(as(addStep(run, 1)))).toBe(DENIED);
    expect(await failsWith(as(sql`insert into traceeval.sandbox_messages (sandbox_id, channel, body) values (${box}, 'NOTE', 'Planted')`))).toBe(DENIED);
    expect(await failsWith(as(sql`insert into traceeval.agent_workflows (owner_id, name, slug, orchestration_mode, executor_prompt, model_id) values (${owner}, 'Planted', 'planted', 'SINGLE_REACT', 'x', 'm-1')`))).toBe(DENIED);
  });

  test("a run cannot borrow someone else's workflow or sandbox", async () => {
    const workflow = (await listWorkflows(owner))[0]!.id;
    const { box } = await startRun(owner, workflow);
    await asServer((tx) => addStarterTeams(tx, stranger));
    const own = (await listWorkflows(stranger))[0]!.id;
    const insert = (w: string, s: string) => asUser(stranger, (tx) => tx.execute(sql`insert into traceeval.agent_runs (owner_id, workflow_id, sandbox_id, trigger_source, goal_prompt, config_snapshot) values (${stranger}, ${w}, ${s}, 'PLAYGROUND', 'Test', '{}')`));
    expect(await failsWith(insert(own, box))).toBe(DENIED);
    expect(await failsWith(startRun(stranger, workflow))).toBe(DENIED);
    expect(await failsWith(startRun(stranger, own))).toBeUndefined();
  });

  test("a query without a user sees only the built-in tools", async () => {
    expect(await asServer(async (tx) => {
      await tx.execute(sql`set local role traceeval_member`);
      return [(await tx.select().from(agentRuns)).length, (await tx.select().from(mcpTools)).every((t) => t.isBuiltin)];
    })).toEqual([0, true]);
  });
});

describe("a recorded step", () => {
  test("cannot be edited, by its owner or by the server", async () => {
    const { run } = await startRun(owner, (await listWorkflows(owner))[0]!.id);
    expect(await failsWith(asUser(owner, (tx) => tx.execute(sql`update traceeval.trace_spans set cost_usd = 0 where run_id = ${run}`)))).toBe(DENIED);
    expect(await failsWith(asServer((tx) => tx.execute(sql`update traceeval.trace_spans set cost_usd = 0 where run_id = ${run}`)))).toBe(DENIED);
    await expect(admin`update traceeval.trace_spans set cost_usd = 0 where run_id = ${run}`).rejects.toThrow("cannot be changed");
    expect(await failsWith(asUser(owner, (tx) => tx.execute(sql`delete from traceeval.trace_spans where run_id = ${run}`)))).toBe(DENIED);
  });

  test("cannot be added twice at one place, and goes with its run", async () => {
    const { run } = await startRun(owner, (await listWorkflows(owner))[0]!.id);
    expect(await failsWith(asUser(owner, (tx) => tx.execute(addStep(run, 0))))).toBe("23505");
    await asUser(owner, (tx) => tx.delete(agentRuns).where(eq(agentRuns.id, run)));
    expect(await admin`select 1 from traceeval.trace_spans where run_id = ${run}`).toHaveLength(0);
  });

  test("a run waits for approval exactly when it knows what for", async () => {
    const { run } = await startRun(owner, (await listWorkflows(owner))[0]!.id);
    expect(await failsWith(asUser(owner, (tx) => tx.execute(sql`update traceeval.agent_runs set status = 'AWAITING_APPROVAL' where id = ${run}`)))).toBe("23514");
    expect(await failsWith(asUser(owner, (tx) => tx.execute(sql`update traceeval.agent_runs set status = 'COMPLETED', completed_at = now() where id = ${run}`)))).toBe("23514");
  });
});

describe("tools", () => {
  const register = (actor: string, name: string, url = "https://mcp.example.com") =>
    asUser(actor, (tx) => tx.execute(sql`insert into traceeval.mcp_tools (owner_id, server_name, tool_name, description, risk_level, input_schema, endpoint_url) values (${actor}, 'mine', ${name}, 'x', 'LOW', '{}', ${url})`));

  test("the built-in ones cannot be changed or imitated", async () => {
    expect(await asUser(owner, (tx) => tx.execute(sql`update traceeval.mcp_tools set risk_level = 'LOW' where tool_name = 'issue_order_refund' returning id`))).toHaveLength(0);
    expect(await asUser(owner, (tx) => tx.execute(sql`delete from traceeval.mcp_tools returning id`))).toHaveLength(0);
    expect(await failsWith(register(owner, "issue_order_refund"))).toBe(DENIED);
  });

  test("someone's own are theirs alone, and only over https", async () => {
    expect(await failsWith(register(owner, "lookup_invoice"))).toBeUndefined();
    expect(await asUser(stranger, async (tx) => (await tx.select().from(mcpTools)).some((t) => t.toolName === "lookup_invoice"))).toBe(false);
    expect(await failsWith(register(owner, "plain", "http://169.254.169.254/"))).toBe("23514");
  });
});

describe("the shared demo account", () => {
  test("its samples cannot be changed by a visitor", async () => {
    const run = stableId(`demo-run:${demo}:refund-waiting`);
    const as = (query: ReturnType<typeof sql>) => asUser(visit("a"), (tx) => tx.execute(query));
    for (const query of [
      sql`update traceeval.agent_workflows set name = 'Vandalized' returning id`, sql`delete from traceeval.agent_workflows returning id`, sql`delete from traceeval.agent_runs returning id`,
      sql`update traceeval.agent_runs set goal_prompt = goal_prompt, status = status returning id`, sql`update traceeval.sandbox_commerce_orders set refunded_amount_usd = 0 returning id`, sql`delete from traceeval.eval_runs returning id`,
      sql`update traceeval.profiles set full_name = 'Somebody' returning id`,
    ]) expect(await as(query).then((rows) => rows.length, () => 0)).toBe(0);
    expect(await failsWith(as(addStep(run, 99)))).toBe(DENIED);
    expect((await listWorkflows(visit("b"))).map((w) => w.name)).not.toContain("Vandalized");
  });

  test("a visitor can run a sample team, and no other visitor sees it", async () => {
    const workflow = (await listWorkflows(visit("a")))[0]!;
    expect(workflow.isSample).toBe(true);
    const { run, box } = await startRun(visit("a"), workflow.id);
    expect(await loadRun(visit("a"), run)).not.toBeNull();
    expect(await loadRun(visit("b"), run)).toBeNull();
    expect((await listRuns(visit("b"))).every((r) => r.isSample)).toBe(true);
    // Also not by asking for the parts directly.
    await asServer((tx) => tx.execute(sql`insert into traceeval.sandbox_messages (sandbox_id, channel, body) values (${box}, 'NOTE', 'Private')`));
    const parts = (session: string) => asUser(visit(session), async (tx) => [(await tx.select().from(traceSpans).where(eq(traceSpans.runId, run))).length, (await tx.execute(sql`select 1 from traceeval.sandbox_messages where sandbox_id = ${box}`)).length]);
    expect([await parts("a"), await parts("b")]).toEqual([[1, 1], [0, 0]]);
    expect(await failsWith(asUser(visit("b"), (tx) => tx.execute(addStep(run, 1))))).toBe(DENIED);
    expect(await failsWith(asUser(visit("b"), (tx) => tx.execute(sql`insert into traceeval.sandbox_messages (sandbox_id, channel, body) values (${box}, 'NOTE', 'Planted')`)))).toBe(DENIED);
  });

  test("is rebuilt once when old, keeps its ids, and leaves a visitor's run for a day", async () => {
    const ids = async () => (await listRuns(visit("z"))).map((r) => r.id);
    const before = await ids();
    const { run } = await startRun(visit("c"), (await listWorkflows(visit("c")))[0]!.id);
    expect(await seedDemo({ userId: demo, olderThanMinutes: 60 })).toBe(false);
    const later = new Date(Date.now() + 2 * 3_600_000);
    const all = await Promise.all([1, 2, 3].map(() => seedDemo({ userId: demo, olderThanMinutes: 60, now: later })));
    expect(all.filter(Boolean)).toHaveLength(1);
    expect(await ids()).toEqual(before);
    expect(await loadRun(visit("c"), run)).not.toBeNull();
    await seedDemo({ userId: demo, now: new Date(Date.now() + 25 * 3_600_000) });
    expect(await loadRun(visit("c"), run)).toBeNull();
    await seedDemo({ userId: demo });
  });

  test("its login cannot be changed, and other accounts are not affected", async () => {
    await expect(admin`update auth.users set encrypted_password = 'x' where id = ${demo}`).rejects.toThrow("cannot be changed");
    await expect(admin`update auth.users set email = 'x@example.com' where id = ${demo}`).rejects.toThrow("cannot be changed");
    await admin`update auth.users set encrypted_password = 'x' where id = ${owner}`;
  });
});

test("a new account starts with three teams of its own and a shop, once", async () => {
  await asServer((tx) => addStarterTeams(tx, owner));
  const teams = await listWorkflows(owner);
  expect(teams).toHaveLength(3);
  expect(teams.every((t) => !t.isSample)).toBe(true);
  expect((await loadSandbox(owner))!.orders).toHaveLength(20);
  expect(await asUser(owner, (tx) => tx.execute(sql`update traceeval.agent_workflows set max_steps = 5 where id = ${teams[0]!.id} returning id`))).toHaveLength(1);
  expect(await failsWith(asUser(owner, (tx) => tx.execute(sql`update traceeval.agent_workflows set is_sample = true`)))).toBe(DENIED);
});

test("every table has row-level security on, and the browser roles reach nothing", async () => {
  expect(await admin`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('traceeval', 'traceeval_private') and c.relkind = 'r' and not c.relrowsecurity`).toHaveLength(0);
  for (const role of ["anon", "authenticated"]) {
    expect(await failsWith(admin.begin(async (tx) => { await tx.unsafe(`set local role ${role}`); await tx`select * from traceeval.agent_runs`; }))).toBe(DENIED);
  }
});
