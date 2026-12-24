import { sql } from "drizzle-orm";
import type { Tx } from "../db/client";
import { sandboxCustomers, sandboxes, sandboxIssues, sandboxOrders, sandboxPullRequests } from "../db/schema";
import { sandboxRows } from "./fixtures";

/** A fresh copy of the shop. */
export async function openSandbox(tx: Tx, { id, ownerId, sessionKey = null, isSample = false, isWorkbench = false, now }: { id: string; ownerId: string; sessionKey?: string | null; isSample?: boolean; isWorkbench?: boolean; now: Date }) {
  const { customers, orders, issues, pullRequests } = sandboxRows(now);
  const inside = <T extends object>(rows: T[]) => rows.map((row) => ({ sandboxId: id, ...row }));
  await tx.insert(sandboxes).values({ id, ownerId, sessionKey, isSample, isWorkbench, createdAt: now });
  await tx.insert(sandboxCustomers).values(inside(customers));
  await tx.insert(sandboxOrders).values(inside(orders));
  await tx.insert(sandboxIssues).values(inside(issues));
  await tx.insert(sandboxPullRequests).values(inside(pullRequests));
}

/** The same shop once more, as it is now. What happens in one does not reach the other. */
export async function copySandbox(tx: Tx, { from, to, ownerId, sessionKey }: { from: string; to: string; ownerId: string; sessionKey: string | null }) {
  await tx.insert(sandboxes).values({ id: to, ownerId, sessionKey });
  // Customers come before the orders that point to them. Messages keep their numbers, because the history refers to them.
  const COLUMNS = {
    sandbox_customers: "id, name, email, tier, lifetime_value_usd, customer_since, account_note",
    sandbox_commerce_orders: "id, customer_id, customer_name, customer_email, item_name, amount_usd, status, refunded_amount_usd, ordered_at, delivered_at, updated_at",
    sandbox_issues: "number, title, body, labels, state, author, created_at",
    sandbox_pull_requests: "number, title, body, author, head_branch, state, checks, diff, created_at, merged_at",
    sandbox_messages: "id, channel, recipient, subject, body, created_at",
  };
  for (const [table, columns] of Object.entries(COLUMNS)) {
    const [name, list] = [sql.raw(`traceeval.${table}`), sql.raw(columns)];
    await tx.execute(sql`insert into ${name} (sandbox_id, ${list}) overriding system value select ${to}::uuid, ${list} from ${name} where sandbox_id = ${from}`);
  }
}

/**
 * Takes a copied shop back to how it was after one step of a run. Every change was written down with the row before it, so
 * for each row the oldest change that has to go tells what to put back. In the shop of the samples, runs that started
 * later have to go as well.
 */
export async function rewindSandbox(tx: Tx, { from, to, runId, step }: { from: string; to: string; runId: string; step: number }) {
  const undone = (entity: "ORDER" | "PULL_REQUEST" | "MESSAGE") => sql`
    select distinct on (c.entity_id) c.entity_id, c.before from traceeval.sandbox_changes c
    where c.sandbox_id = ${from} and c.entity = ${entity} and (
      (c.run_id = ${runId} and c.step_index > ${step})
      or c.run_id in (select r.id from traceeval.agent_runs r, traceeval.agent_runs own where own.id = ${runId} and r.sandbox_id = ${from} and r.created_at > own.created_at))
    order by c.entity_id, c.id`;
  await tx.execute(sql`
    update traceeval.sandbox_commerce_orders o set status = b.status, refunded_amount_usd = b.refunded_amount_usd, delivered_at = b.delivered_at, updated_at = b.updated_at
    from (${undone("ORDER")}) u, jsonb_populate_record(null::traceeval.sandbox_commerce_orders, u.before) b where o.sandbox_id = ${to} and o.id = u.entity_id`);
  await tx.execute(sql`
    update traceeval.sandbox_pull_requests p set state = b.state, merged_at = b.merged_at
    from (${undone("PULL_REQUEST")}) u, jsonb_populate_record(null::traceeval.sandbox_pull_requests, u.before) b where p.sandbox_id = ${to} and p.number = u.entity_id::integer`);
  await tx.execute(sql`delete from traceeval.sandbox_messages m using (${undone("MESSAGE")}) u where m.sandbox_id = ${to} and m.id = u.entity_id::bigint`);
}
