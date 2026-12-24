import type { Metadata } from "next";
import type { ReactNode } from "react";
import { EmptyWorkspace } from "@/components/empty-workspace";
import { ConnectForm } from "@/components/tools/connect-form";
import { ToolInspector } from "@/components/tools/inspector";
import { SubmitButton } from "@/components/ui/submit-button";
import { requireMember } from "@/lib/auth";
import { inOrder, isToolName, SERVERS, type ToolName } from "@/lib/mcp/tools";
import { cn, formatAgo } from "@/lib/utils";
import { listTools, loadSandbox } from "@/lib/workspace";
import { resetShopAction } from "./actions";

export const metadata: Metadata = { title: "Tools" };

/** Arguments to start from, so the first click shows something. */
const EXAMPLES: Record<ToolName, Record<string, unknown>> = {
  query_orders: { customer_id: "C-104" }, get_customer_profile: { customer_id: "C-131" }, issue_order_refund: { order_id: "ORD-882", amount_usd: 20, reason: "Scratched on arrival" }, update_order_status: { order_id: "ORD-879", status: "DELIVERED" },
  search_issues: { query: "checkout" }, get_pull_request_diff: { pull_number: 214 }, merge_pull_request: { pull_number: 212 },
  draft_internal_note: { subject: "Try-out", body: "Written from the tool inspector." }, post_slack_message: { channel: "#support", text: "Hello from the tool inspector." }, send_customer_email: { to: "maya.lindgren@example.com", subject: "Your order ORD-882", body: "Your order is on its way." },
};
const usd = (value: string) => `$${Number(value).toFixed(2)}`;

function Table({ caption, head, rows }: { caption: string; head: string[]; rows: { key: string | number; cells: ReactNode[] }[] }) {
  return (
    <div className="overflow-x-auto border-y" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full min-w-xl text-left">
        <thead className="border-b text-sm text-muted"><tr>{head.map((h) => <th key={h} className="py-2 pr-6 font-normal">{h}</th>)}</tr></thead>
        <tbody className="divide-y">{rows.map(({ key, cells }) => <tr key={key} className="align-top">{cells.map((cell, i) => <td key={i} className="py-2.5 pr-6">{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export default async function ToolsPage() {
  const { user } = await requireMember("/dashboard/mcp");
  const [tools, shop] = await Promise.all([listTools(user), loadSandbox(user)]);
  return (
    <div className="space-y-14">
      <section>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Tools</h1>
        <p className="mt-2 max-w-2xl text-lg text-muted">Tools come from servers that speak the Model Context Protocol. Choose one to call it yourself and read the messages that go back and forth.</p>
        <div className="mt-8">
          <ToolInspector about={SERVERS} tools={tools.map((t) => ({ id: t.id, server: t.serverName, name: t.toolName, description: t.description, risk: t.riskLevel, schema: { ...t.inputSchema, properties: inOrder(t.toolName, (t.inputSchema.properties ?? {}) as Record<string, unknown>) }, outside: !t.isBuiltin, example: isToolName(t.toolName) ? EXAMPLES[t.toolName] : {} }))} />
        </div>
      </section>

      <section>
        <h2 className="text-3xl font-bold tracking-tight">Connect another server</h2>
        <p className="mt-2 mb-6 max-w-2xl text-muted">Its tools appear above, and you can give them to a team. They start as high risk, whatever the server says about them, until you decide otherwise.</p>
        <ConnectForm />
      </section>

      <section>
        <h2 className="text-3xl font-bold tracking-tight">{shop && !shop.isSample ? "Your shop" : "The shop, as the sample runs left it"}</h2>
        <p className="mt-2 max-w-2xl text-muted">Harbor & Pine is invented. Its rows are real rows in PostgreSQL, and the tools read and change them. An order can never be refunded for more than was paid: the table itself refuses.{shop && !shop.isSample && " This copy belongs to the tools above. Each run works in a copy of its own."}</p>
        {shop && !shop.isSample && <form action={resetShopAction} className="mt-4"><SubmitButton variant="outline" pendingText="Opening a new shop">Start over with a fresh shop</SubmitButton></form>}
        {!shop ? <div className="mt-6"><EmptyWorkspace /></div> : (
          <div className="mt-8 space-y-10">
            <div><h3 className="mb-3 text-xl font-bold">Orders</h3>
              <Table caption="Orders" head={["Order", "Customer", "Item", "Paid", "Refunded", "Status", "Delivered"]} rows={shop.orders.map((o) => ({ key: o.id, cells: [
                <span key="id" className="num whitespace-nowrap">{o.id}</span>, <span key="c">{o.customerName} <span className="num whitespace-nowrap text-muted">{o.customerId}</span></span>, o.itemName, <span key="a" className="num">{usd(o.amountUsd)}</span>,
                <span key="r" className={cn("num", Number(o.refundedAmountUsd) === 0 && "text-muted")}>{usd(o.refundedAmountUsd)}</span>, o.status.charAt(0) + o.status.slice(1).toLowerCase(), o.deliveredAt ? <span key="d" className="whitespace-nowrap">{formatAgo(o.deliveredAt)}</span> : <span key="d" className="text-muted">not yet</span>,
              ] }))} /></div>
            <div><h3 className="mb-3 text-xl font-bold">Messages</h3>
              {shop.messages.length === 0 && <p className="border-y py-5 text-muted">No messages yet.</p>}
              <ul className="divide-y border-y empty:hidden">{shop.messages.map((m) => (
                <li key={m.id} className="py-3"><details><summary><span className="font-bold">{{ EMAIL: "Email", NOTE: "Internal note", SLACK: "Chat message" }[m.channel]}{m.recipient && ` to ${m.recipient}`}</span>{m.subject && `, ${m.subject}`} <span className="text-sm text-muted">{formatAgo(m.createdAt)}</span></summary><p className="mt-2 max-w-3xl whitespace-pre-wrap">{m.body}</p></details></li>
              ))}</ul></div>
            <div><h3 className="mb-3 text-xl font-bold">Pull requests</h3>
              <Table caption="Pull requests" head={["Number", "Title", "Author", "Checks", "State"]} rows={shop.pullRequests.map((p) => ({ key: p.number, cells: [`#${p.number}`, p.title, p.author, p.checks.toLowerCase(), p.state.toLowerCase()] }))} /></div>
            <div><h3 className="mb-3 text-xl font-bold">Issues</h3>
              <Table caption="Issues" head={["Number", "Title", "Labels", "State"]} rows={shop.issues.map((i) => ({ key: i.number, cells: [`#${i.number}`, i.title, i.labels.join(", "), i.state.toLowerCase()] }))} /></div>
          </div>
        )}
      </section>
    </div>
  );
}
