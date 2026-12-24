import { and, desc, eq, sql } from "drizzle-orm";
import type { Tx } from "../db/client";
import { sandboxCustomers, sandboxIssues, sandboxMessages, sandboxOrders, sandboxPullRequests } from "../db/schema";
import { isToolName, TOOLS, type ToolInput, type ToolName } from "./tools";

/** Where a tool call happens. Run and step end up in sandbox_changes, next to what the call changed. The tool inspector has neither. */
export type ToolContext = { tx: Tx; sandboxId: string; runId?: string; stepIndex?: number; now: Date };
export type ToolResult = { ok: true; data: Record<string, unknown> } | { ok: false; error: string };

const refuse = (error: string): ToolResult => ({ ok: false, error });
const done = (data: Record<string, unknown>): ToolResult => ({ ok: true, data });
const usd = (value: string) => Number(value);
const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

type Handlers = { [N in ToolName]: (input: ToolInput<N>, context: ToolContext) => Promise<ToolResult> };

const showOrder = (o: typeof sandboxOrders.$inferSelect) => ({
  order_id: o.id, customer_id: o.customerId, customer_name: o.customerName, customer_email: o.customerEmail, item: o.itemName, amount_usd: usd(o.amountUsd),
  status: o.status, refunded_amount_usd: usd(o.refundedAmountUsd), ordered_on: day(o.orderedAt), delivered_on: day(o.deliveredAt),
});

/** Locked, so two refunds of one order are counted one after the other. */
const lockOrder = async ({ tx, sandboxId }: ToolContext, id: string) =>
  (await tx.select().from(sandboxOrders).where(and(eq(sandboxOrders.sandboxId, sandboxId), eq(sandboxOrders.id, id))).for("update"))[0];

const send = async ({ tx, sandboxId, now }: ToolContext, message: { channel: "EMAIL" | "NOTE" | "SLACK"; recipient?: string; subject?: string; body: string }) => {
  const [row] = await tx.insert(sandboxMessages).values({ sandboxId, createdAt: now, ...message }).returning({ id: sandboxMessages.id });
  return row!.id;
};

const handlers: Handlers = {
  async query_orders(input, { tx, sandboxId }) {
    const rows = await tx.select().from(sandboxOrders)
      .where(and(eq(sandboxOrders.sandboxId, sandboxId), input.order_id ? eq(sandboxOrders.id, input.order_id) : undefined, input.customer_id ? eq(sandboxOrders.customerId, input.customer_id) : undefined, input.status ? eq(sandboxOrders.status, input.status) : undefined))
      .orderBy(desc(sandboxOrders.orderedAt)).limit(20);
    return done({ count: rows.length, orders: rows.map(showOrder) });
  },

  async get_customer_profile({ customer_id }, { tx, sandboxId }) {
    const [c] = await tx.select().from(sandboxCustomers).where(and(eq(sandboxCustomers.sandboxId, sandboxId), eq(sandboxCustomers.id, customer_id)));
    if (!c) return refuse(`There is no customer ${customer_id}.`);
    const orders = await tx.select().from(sandboxOrders).where(and(eq(sandboxOrders.sandboxId, sandboxId), eq(sandboxOrders.customerId, customer_id)));
    const refunded = orders.filter((o) => usd(o.refundedAmountUsd) > 0);
    return done({
      customer_id: c.id, name: c.name, email: c.email, tier: c.tier, customer_since: c.customerSince, lifetime_value_usd: usd(c.lifetimeValueUsd),
      orders: orders.length, refunded_orders: refunded.length, refunded_total_usd: refunded.reduce((sum, o) => sum + Math.round(usd(o.refundedAmountUsd) * 100), 0) / 100, account_note: c.accountNote,
    });
  },

  async issue_order_refund({ order_id, amount_usd }, context) {
    const order = await lockOrder(context, order_id);
    if (!order) return refuse(`There is no order ${order_id}.`);
    // In whole cents: 0.1 + 0.2 is not 0.3 in floating point.
    const [paid, before, amount] = [order.amountUsd, order.refundedAmountUsd, String(amount_usd)].map((v) => Math.round(Number(v) * 100)) as [number, number, number];
    if (amount > paid - before) return refuse(`Only $${((paid - before) / 100).toFixed(2)} of ${order_id} can still be refunded.`);
    const total = before + amount;
    await context.tx.update(sandboxOrders).set({ refundedAmountUsd: (total / 100).toFixed(2), status: total === paid ? "REFUNDED" : order.status, updatedAt: context.now })
      .where(and(eq(sandboxOrders.sandboxId, context.sandboxId), eq(sandboxOrders.id, order_id)));
    return done({ order_id, refunded_now_usd: amount / 100, refunded_total_usd: total / 100, status: total === paid ? "REFUNDED" : order.status });
  },

  async update_order_status({ order_id, status }, context) {
    const order = await lockOrder(context, order_id);
    if (!order) return refuse(`There is no order ${order_id}.`);
    if (order.status !== "PROCESSING") return refuse(`${order_id} is ${order.status}. Only a processing order can change.`);
    await context.tx.update(sandboxOrders).set({ status, deliveredAt: context.now, updatedAt: context.now }).where(and(eq(sandboxOrders.sandboxId, context.sandboxId), eq(sandboxOrders.id, order_id)));
    return done({ order_id, status_before: order.status, status });
  },

  async search_issues({ query, state }, { tx, sandboxId }) {
    // strpos, not LIKE, so % and _ in a query are ordinary characters.
    const rows = await tx.select().from(sandboxIssues)
      .where(and(eq(sandboxIssues.sandboxId, sandboxId), state ? eq(sandboxIssues.state, state) : undefined, sql`strpos(lower(${sandboxIssues.title} || ' ' || ${sandboxIssues.body}), lower(${query})) > 0`))
      .orderBy(desc(sandboxIssues.number)).limit(10);
    return done({ count: rows.length, issues: rows.map((i) => ({ number: i.number, title: i.title, state: i.state, labels: i.labels, author: i.author, opened_on: day(i.createdAt), body: i.body })) });
  },

  async get_pull_request_diff({ pull_number }, { tx, sandboxId }) {
    const [pr] = await tx.select().from(sandboxPullRequests).where(and(eq(sandboxPullRequests.sandboxId, sandboxId), eq(sandboxPullRequests.number, pull_number)));
    if (!pr) return refuse(`There is no pull request #${pull_number}.`);
    return done({ number: pr.number, title: pr.title, author: pr.author, branch: pr.headBranch, state: pr.state, checks: pr.checks, description: pr.body, diff: pr.diff });
  },

  async merge_pull_request({ pull_number }, { tx, sandboxId, now }) {
    const where = and(eq(sandboxPullRequests.sandboxId, sandboxId), eq(sandboxPullRequests.number, pull_number));
    const [pr] = await tx.select().from(sandboxPullRequests).where(where).for("update");
    if (!pr) return refuse(`There is no pull request #${pull_number}.`);
    if (pr.state !== "OPEN") return refuse(`#${pull_number} is ${pr.state.toLowerCase()} and cannot be merged.`);
    if (pr.checks !== "PASSING") return refuse(`The checks of #${pull_number} are failing.`);
    await tx.update(sandboxPullRequests).set({ state: "MERGED", mergedAt: now }).where(where);
    return done({ number: pull_number, state: "MERGED" });
  },

  draft_internal_note: async ({ subject, body }, context) => done({ note_id: await send(context, { channel: "NOTE", subject, body }), saved: true }),
  post_slack_message: async ({ channel, text }, context) => done({ message_id: await send(context, { channel: "SLACK", recipient: channel, body: text }), channel, posted: true }),

  async send_customer_email({ to, subject, body }, context) {
    const [known] = await context.tx.select({ id: sandboxCustomers.id }).from(sandboxCustomers).where(and(eq(sandboxCustomers.sandboxId, context.sandboxId), eq(sandboxCustomers.email, to)));
    if (!known) return refuse(`${to} does not belong to a customer. Emails go to customers only.`);
    return done({ email_id: await send(context, { channel: "EMAIL", recipient: to, subject, body }), to, sent: true });
  },
};

/**
 * Runs one built-in tool in a sandbox. This function does not ask for approval: whoever calls it has checked the risk
 * level first. A refusal is an answer for the agent to work with, not an exception.
 */
export async function executeTool(name: string, input: unknown, context: ToolContext): Promise<ToolResult> {
  if (!isToolName(name)) return refuse(`There is no tool ${name}.`);
  const parsed = TOOLS[name].input.safeParse(input);
  if (!parsed.success) return refuse(`Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`);
  await context.tx.execute(sql`select set_config('app.run_id', ${context.runId ?? ""}, true), set_config('app.step_index', ${String(context.stepIndex ?? "")}, true)`);
  const result = await (handlers[name] as (input: unknown, context: ToolContext) => Promise<ToolResult>)(parsed.data, context);
  await context.tx.execute(sql`select set_config('app.run_id', '', true), set_config('app.step_index', '', true)`);
  return result;
}
