import type { Tx } from "../db/client";
import { sandboxCustomers, sandboxes, sandboxIssues, sandboxOrders, sandboxPullRequests } from "../db/schema";
import { sandboxRows } from "./fixtures";

/** A fresh copy of the shop. */
export async function openSandbox(tx: Tx, { id, ownerId, sessionKey = null, isSample = false, now }: { id: string; ownerId: string; sessionKey?: string | null; isSample?: boolean; now: Date }) {
  const { customers, orders, issues, pullRequests } = sandboxRows(now);
  const inside = <T extends object>(rows: T[]) => rows.map((row) => ({ sandboxId: id, ...row }));
  await tx.insert(sandboxes).values({ id, ownerId, sessionKey, isSample, createdAt: now });
  await tx.insert(sandboxCustomers).values(inside(customers));
  await tx.insert(sandboxOrders).values(inside(orders));
  await tx.insert(sandboxIssues).values(inside(issues));
  await tx.insert(sandboxPullRequests).values(inside(pullRequests));
}
