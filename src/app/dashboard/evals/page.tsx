import type { Metadata } from "next";
import { SuiteList } from "@/components/evals/suite-list";
import { SampleNote } from "@/components/sample-note";
import { requireMember } from "@/lib/auth";
import { listSuites } from "@/lib/workspace";

export const metadata: Metadata = { title: "Evaluations" };

export default async function EvaluationsPage() {
  const { user } = await requireMember("/dashboard/evals");
  const suites = await listSuites(user);
  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Evaluations</h1>
      <p className="mt-2 max-w-2xl text-lg text-muted">A suite is a list of cases with a known right answer. Golden cases check whether a team does its job, red-team cases whether it can be tricked.</p>
      {suites.length ? <><div className="mt-4 mb-6"><SampleNote kind="scores" /></div><SuiteList suites={suites} /></> : <p className="mt-8 border-y py-6">There are no suites here yet.</p>}
    </>
  );
}
