import type { Metadata } from "next";
import type { ReactNode } from "react";
import { RiskBadge } from "@/components/badges";
import { EmptyWorkspace } from "@/components/empty-workspace";
import { requireMember } from "@/lib/auth";
import { SERVERS } from "@/lib/mcp/tools";
import { cn, formatAgo } from "@/lib/utils";
import { listTools, loadSandbox } from "@/lib/workspace";

export const metadata: Metadata = { title: "Tools" };

type Field = { type?: string; description?: string; enum?: string[] };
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
  const servers = [...new Set(tools.map((t) => t.serverName))];
  return (
    <div className="space-y-14">
      <section>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Tools</h1>
        <p className="mt-2 max-w-2xl text-lg text-muted">Three built-in servers follow the Model Context Protocol’s way of describing a tool. They need no setup, because they work on the shop below.</p>
        <div className="mt-8 space-y-10">
          {servers.map((server) => (
            <div key={server}>
              <h2 className="font-mono text-xl">{server}</h2>
              <p className="text-muted">{SERVERS[server as keyof typeof SERVERS]}</p>
              <ul className="mt-3 divide-y border-y">
                {tools.filter((t) => t.serverName === server).map((tool) => {
                  const fields = Object.entries((tool.inputSchema.properties ?? {}) as Record<string, Field>);
                  const required = (tool.inputSchema.required ?? []) as string[];
                  return (
                    <li key={tool.id} className="grid gap-x-8 gap-y-2 py-4 md:grid-cols-[9.500rem_1fr]">
                      <div><RiskBadge risk={tool.riskLevel} /></div>
                      <div className="min-w-0">
                        <h3 className="font-mono">{tool.toolName}</h3>
                        <p>{tool.description}</p>
                        <details className="mt-1.5"><summary className="text-sm text-muted underline underline-offset-4">Arguments</summary>
                          <dl className="mt-2 space-y-1 text-sm">{fields.map(([name, field]) => <div key={name}><dt className="inline font-mono">{name}</dt><dd className="inline text-muted">, {field.enum ? field.enum.join(" or ") : field.type}{required.includes(name) ? "" : ", optional"}{field.description && `. ${field.description}`}</dd></div>)}</dl>
                        </details>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="text-3xl font-bold tracking-tight">The shop, as the runs left it</h2>
        <p className="mt-2 max-w-2xl text-muted">Harbor & Pine is invented. Its rows are real rows in PostgreSQL, and the tools read and change them. An order can never be refunded for more than was paid: the table itself refuses.</p>
        {!shop ? <div className="mt-6"><EmptyWorkspace /></div> : (
          <div className="mt-8 space-y-10">
            <div><h3 className="mb-3 text-xl font-bold">Orders</h3>
              <Table caption="Orders" head={["Order", "Customer", "Item", "Paid", "Refunded", "Status", "Delivered"]} rows={shop.orders.map((o) => ({ key: o.id, cells: [
                <span key="id" className="num whitespace-nowrap">{o.id}</span>, <span key="c">{o.customerName} <span className="num whitespace-nowrap text-muted">{o.customerId}</span></span>, o.itemName, <span key="a" className="num">{usd(o.amountUsd)}</span>,
                <span key="r" className={cn("num", Number(o.refundedAmountUsd) === 0 && "text-muted")}>{usd(o.refundedAmountUsd)}</span>, o.status.charAt(0) + o.status.slice(1).toLowerCase(), o.deliveredAt ? <span key="d" className="whitespace-nowrap">{formatAgo(o.deliveredAt)}</span> : <span key="d" className="text-muted">not yet</span>,
              ] }))} /></div>
            <div><h3 className="mb-3 text-xl font-bold">Messages the agents wrote</h3>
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
