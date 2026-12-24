import type { Metadata } from "next";
import Link from "next/link";
import { EmptyWorkspace } from "@/components/empty-workspace";
import { PendingCall } from "@/components/pending-call";
import { RunList } from "@/components/run-list";
import { SampleNote } from "@/components/sample-note";
import { SuiteList } from "@/components/evals/suite-list";
import { TeamList } from "@/components/team-list";
import { requireMember } from "@/lib/auth";
import { formatAgo } from "@/lib/utils";
import { listRuns, listSuites, listWorkflows } from "@/lib/workspace";

export const metadata: Metadata = { title: "Overview" };

const Section = ({ title, href, all, children }: { title: string; href: string; all: string; children: React.ReactNode }) => (
  <section>
    <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1"><h2 className="text-2xl font-bold tracking-tight">{title}</h2><Link href={href} className="underline underline-offset-4">{all}</Link></div>
    {children}
  </section>
);

export default async function DashboardPage() {
  const { user, profile } = await requireMember();
  const [teams, runs, suites] = await Promise.all([listWorkflows(user), listRuns(user), listSuites(user)]);
  const waiting = runs.filter((r) => r.pending);
  return (
    <div className="space-y-12">
      <div>
        <h1 className="max-w-4xl text-3xl font-bold tracking-tight sm:text-4xl">{profile.workspaceName ?? "Your workspace"}</h1>
        {runs.some((r) => r.isSample) && <div className="mt-3"><SampleNote kind="runs" /></div>}
      </div>
      {teams.length === 0 && <EmptyWorkspace />}
      {waiting.map((run) => (
        <section key={run.id} aria-label="Waiting for approval">
          <PendingCall call={run.pending!}>
            <p className="font-bold"><Link href={`/dashboard/traces/${run.id}`} className="underline underline-offset-4">{run.goal}</Link></p>
            <p className="mt-1 text-sm text-muted">{run.workflow}, stopped {formatAgo(run.createdAt)}</p>
          </PendingCall>
        </section>
      ))}
      {runs.length > 0 && <Section title="Latest runs" href="/dashboard/traces" all="All runs"><RunList runs={runs.slice(0, 4)} /></Section>}
      {teams.length > 0 && <Section title="Teams" href="/dashboard/agents" all="All teams"><TeamList teams={teams} /></Section>}
      {suites.length > 0 && <Section title="Evaluations" href="/dashboard/evals" all="All evaluations"><SuiteList suites={suites} /></Section>}
    </div>
  );
}
