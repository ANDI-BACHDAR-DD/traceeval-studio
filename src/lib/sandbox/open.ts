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
  // Customers come before the orders that point to them. Messages get new numbers, in the old order.
  const COLUMNS = {
    sandbox_customers: "id, name, email, tier, lifetime_value_usd, customer_since, account_note",
    sandbox_commerce_orders: "id, customer_id, customer_name, customer_email, item_name, amount_usd, status, refunded_amount_usd, ordered_at, delivered_at, updated_at",
    sandbox_issues: "number, title, body, labels, state, author, created_at",
    sandbox_pull_requests: "number, title, body, author, head_branch, state, checks, diff, created_at, merged_at",
    sandbox_messages: "channel, recipient, subject, body, created_at",
  };
  for (const [table, columns] of Object.entries(COLUMNS)) {
    const [name, list] = [sql.raw(`traceeval.${table}`), sql.raw(columns)];
    await tx.execute(sql`insert into ${name} (sandbox_id, ${list}) select ${to}::uuid, ${list} from ${name} where sandbox_id = ${from}${table === "sandbox_messages" ? sql` order by id` : sql``}`);
  }
}
