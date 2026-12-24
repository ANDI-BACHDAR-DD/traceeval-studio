import type { Metadata } from "next";
import Link from "next/link";
import { RunList } from "@/components/run-list";
import { SampleNote } from "@/components/sample-note";
import { TraceKey } from "@/components/trace/trace-strip";
import { requireMember } from "@/lib/auth";
import { listRuns } from "@/lib/workspace";

export const metadata: Metadata = { title: "Runs" };

export default async function RunsPage({ searchParams }: PageProps<"/dashboard/traces">) {
  const measured = (await searchParams).of === "evaluations";
  const { user } = await requireMember("/dashboard/traces");
  const runs = await listRuns(user, { measured });
  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Runs</h1>
      <p className="mt-2 max-w-2xl text-lg text-muted">Everything your teams did, newest first. Each lane is an agent, and time goes from left to right.</p>
      <nav aria-label="Which runs" className="mt-6 flex gap-5">{([["Started by people and programs", "/dashboard/traces", !measured], ["Started by evaluations", "/dashboard/traces?of=evaluations", measured]] as const).map(([text, href, here]) => <Link key={href} href={href} aria-current={here ? "page" : undefined} className="border-b-2 border-transparent text-muted hover:text-ink aria-[current=page]:border-brand aria-[current=page]:text-ink">{text}</Link>)}</nav>
      {runs.length ? (
        <>
          {runs.some((r) => r.isSample) && <div className="mt-4"><SampleNote kind="runs" /></div>}
          <div className="mt-6 mb-4"><TraceKey /></div>
          <RunList runs={runs} />
        </>
      ) : <p className="mt-8 border-y py-6">Nothing has run yet. Runs appear here once a team has started to work.</p>}
    </>
  );
}
