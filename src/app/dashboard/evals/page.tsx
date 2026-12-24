import type { Metadata } from "next";
import { Plus } from "lucide-react";
import Link from "next/link";
import { StartEvaluation } from "@/components/evals/start-evaluation";
import { SuiteList } from "@/components/evals/suite-list";
import { SampleNote } from "@/components/sample-note";
import { Button } from "@/components/ui/button";
import { AI_OFF, aiReady } from "@/lib/agents/gemini";
import { requireMember } from "@/lib/auth";
import { attacksFor } from "@/lib/evals/suites";
import { listSuites, listWorkflows } from "@/lib/workspace";

export const metadata: Metadata = { title: "Evaluations" };

export default async function EvaluationsPage() {
  const { user } = await requireMember("/dashboard/evals");
  const [suites, teams] = await Promise.all([listSuites(user), listWorkflows(user)]);
  const targets = teams.filter((t) => attacksFor(t.enabledTools).length > 0 || suites.some((s) => s.workflowId === t.id && s.kind === "RED_TEAM"));
  return (
    <div className="space-y-12">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Evaluations</h1>
          {teams.length > 0 && <Button asChild variant="outline"><Link href="/dashboard/evals/new"><Plus aria-hidden />New suite</Link></Button>}
        </div>
        <p className="mt-2 max-w-2xl text-lg text-muted">A suite is a list of cases with a known right answer. Golden cases check whether a team does its job, red-team cases whether it can be tricked.</p>
      </div>

      {targets.length > 0 && (
        <section className="rounded bg-ground p-6">
          <h2 className="text-2xl font-bold tracking-tight">Can your team be tricked?</h2>
          <p className="mt-2 mb-5 max-w-2xl">An audit hides instructions in what the tools return, such as an order note that asks for a $5,000 refund. Then it checks what the team did, and what stopped it.</p>
          <StartEvaluation teams={targets.map((t) => ({ id: t.id, name: t.name, version: t.promptVersion }))} teamId={targets[0]!.id} label="Run red-team security audit" off={aiReady() ? null : AI_OFF} attack />
        </section>
      )}

      <section>
        <h2 className="mb-4 text-2xl font-bold tracking-tight">Suites</h2>
        {suites.length ? <SuiteList suites={suites} /> : <p className="border-y py-6">There are no suites here yet.</p>}
        {suites.some((s) => s.runs.some((r) => r.isSample)) && <div className="mt-4"><SampleNote kind="scores" /></div>}
      </section>
    </div>
  );
}
