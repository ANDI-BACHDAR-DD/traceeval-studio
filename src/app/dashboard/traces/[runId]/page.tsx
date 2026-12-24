import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RunBadge, SampleBadge } from "@/components/badges";
import { PendingCall } from "@/components/pending-call";
import { SampleNote } from "@/components/sample-note";
import { StepList } from "@/components/trace/step-list";
import { TraceKey, TraceStrip } from "@/components/trace/trace-strip";
import { requireMember } from "@/lib/auth";
import { formatAgo, formatCount, formatMs, formatUsd } from "@/lib/utils";
import { loadRun } from "@/lib/workspace";

export const metadata: Metadata = { title: "Run" };

type Change = NonNullable<Awaited<ReturnType<typeof loadRun>>>["changes"][number];
function describeChange({ entity, entityId, before, after }: Change): string {
  if (entity === "ORDER") return `${entityId}: refunded $${Number(before?.refunded_amount_usd).toFixed(2)} → $${Number(after.refunded_amount_usd).toFixed(2)}, ${String(before?.status).toLowerCase()} → ${String(after.status).toLowerCase()}`;
  if (entity === "PULL_REQUEST") return `#${entityId}: ${String(before?.state).toLowerCase()} → ${String(after.state).toLowerCase()}`;
  return { EMAIL: `Email to ${after.recipient}: ${after.subject}`, NOTE: `Internal note: ${after.subject}`, SLACK: `Message in ${after.recipient}` }[String(after.channel) as "EMAIL" | "NOTE" | "SLACK"];
}

export default async function RunPage({ params }: PageProps<"/dashboard/traces/[runId]">) {
  const { runId } = await params;
  const { user } = await requireMember(`/dashboard/traces/${runId}`);
  const run = await loadRun(user, runId);
  if (!run) notFound();
  const held = run.trace.filter((s) => s.agentRole === "HUMAN_APPROVAL").reduce((ms, s) => ms + s.durationMs, 0);
  const figures = [["Model turns", `${run.steps} of ${run.config.maxSteps}`], ["Working time", formatMs(run.durationMs)], ...(held ? [["Waited for a person", formatMs(held)]] : []), ["Tokens", formatCount(run.tokens)], ["Cost", formatUsd(run.costUsd)], ["Prompts", run.config.promptVersion]] as [string, string][];
  return (
    <div className="space-y-10">
      <div>
        <div className="flex flex-wrap items-center gap-2"><RunBadge status={run.status} />{run.isSample && <SampleBadge />}</div>
        <h1 className="mt-3 max-w-4xl text-2xl font-bold tracking-tight sm:text-3xl">{run.goal}</h1>
        <p className="mt-2 text-muted"><Link href={`/dashboard/agents/${run.workflowId}`} className="underline underline-offset-4">{run.workflow}</Link>, {formatAgo(run.createdAt)}</p>
        <dl className="mt-5 flex flex-wrap gap-x-10 gap-y-3 border-y py-4">{figures.map(([name, value]) => <div key={name}><dt className="text-sm text-muted">{name}</dt><dd className="num font-bold">{value}</dd></div>)}</dl>
      </div>

      {run.pending && <PendingCall call={run.pending} />}
      {run.finalOutput && <section className="rounded bg-ok-soft p-5"><h2 className="font-bold text-ok">Answer</h2><p className="mt-1 max-w-3xl">{run.finalOutput}</p></section>}
      {run.stopReason && <section className="rounded bg-danger-soft p-5"><h2 className="font-bold text-danger">Why it stopped</h2><p className="mt-1 max-w-3xl">{run.stopReason}</p></section>}

      <section>
        <h2 className="mb-5 text-2xl font-bold tracking-tight">Timeline</h2>
        <TraceStrip steps={run.trace} linkSteps />
        <div className="mt-4"><TraceKey /></div>
      </section>

      {run.changes.length > 0 && (
        <section>
          <h2 className="text-2xl font-bold tracking-tight">What it changed</h2>
          <ul className="mt-4 divide-y border-y">{run.changes.map((c) => <li key={c.id} className="flex flex-wrap justify-between gap-x-6 py-2.5"><span>{describeChange(c)}</span>{c.stepIndex !== null && <a href={`#step-${c.stepIndex + 1}`} className="text-muted underline underline-offset-4">Step {c.stepIndex + 1}</a>}</li>)}</ul>
        </section>
      )}

      <section>
        <h2 className="mb-4 text-2xl font-bold tracking-tight">Step by step</h2>
        <StepList steps={run.trace} />
        {run.isSample && <div className="mt-4"><SampleNote kind="runs" /></div>}
      </section>
    </div>
  );
}
