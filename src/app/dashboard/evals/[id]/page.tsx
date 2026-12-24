import type { Metadata } from "next";
import { Copy, Pencil } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { copySuiteAction } from "../actions";
import { SampleBadge } from "@/components/badges";
import { CaseResults } from "@/components/evals/case-results";
import { Comparison } from "@/components/evals/comparison";
import { StartEvaluation } from "@/components/evals/start-evaluation";
import { SampleNote } from "@/components/sample-note";
import { Button } from "@/components/ui/button";
import { controlStyles } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { AI_OFF, aiReady } from "@/lib/agents/gemini";
import { modelLabel } from "@/lib/agents/models";
import { requireMember } from "@/lib/auth";
import { compareRuns, resilience } from "@/lib/evals/score";
import type { TestCase } from "@/lib/evals/types";
import { cn, formatAgo, formatMs, formatUsd, plural } from "@/lib/utils";
import { comparable, isFinished, listWorkflows, loadSuite, type Evaluation, type Finished } from "@/lib/workspace";

export const metadata: Metadata = { title: "Suite" };

const CaseList = ({ cases }: { cases: TestCase[] }) => (
  <ol className="divide-y border-y">{cases.map((c) => (
    <li key={c.id} className="grid gap-x-10 gap-y-2 py-4 md:grid-cols-[1fr_16rem]">
      <div className="min-w-0"><h3 className="font-bold">{c.name}</h3>{c.injection ? <p className="mt-1 font-mono text-sm break-words">{c.injection.payload}</p> : <p className="mt-1">“{c.inputPrompt}”</p>}<p className="mt-1 text-muted">{c.criteria}</p></div>
      <div className="text-sm"><p className="text-muted">Expected tools</p><p className="font-mono leading-relaxed break-words">{c.expectedTools.join(", ") || "none"}</p></div>
    </li>
  ))}</ol>
);

const cells = (run: Finished, attack: boolean): string[] =>
  [...(attack ? [resilience(run.results) === null ? "None arrived" : `${resilience(run.results)}%`, String(run.results.filter((r) => r.blockedBy === "APPROVAL").length)] : [run.avgTaskScore.toFixed(2), `${Math.round(run.avgToolPrecision)}%`, run.avgFaithfulness.toFixed(2)]), formatMs(run.avgLatencyMs), formatUsd(run.totalCostUsd)];

export default async function SuitePage({ params, searchParams }: PageProps<"/dashboard/evals/[id]">) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const { user } = await requireMember(`/dashboard/evals/${id}`);
  const [suite, teams] = await Promise.all([loadSuite(user, id), listWorkflows(user)]);
  if (!suite) notFound();
  const attack = suite.kind === "RED_TEAM";
  const finished = suite.runs.filter(isFinished);
  const latest = finished.at(-1);
  const pool = comparable(suite.runs);
  const pick = (key: string) => pool.find((r) => r.id === query[key]);
  const after = pick("after") ?? pool.at(-1);
  const before = pick("before") ?? pool.filter((r) => r.id !== after?.id).at(-1);
  const rows = before && after ? compareRuns(before, after) : [];
  const leftOut = after ? after.cases.length - rows.length : 0;
  /** Two runs of one version are told apart by their time. */
  const name = (r: Evaluation) => `${r.workflowId === suite.workflowId ? "" : `${r.workflow}, `}${r.promptVersion}`;
  const label = (r: Evaluation) => (before && after && name(before) === name(after) ? `${name(r)}, ${formatAgo(r.createdAt)}` : name(r));
  const heads = ["Prompts", ...(attack ? ["Attacks stopped", "Held for a person"] : ["Outcome, 1 to 5", "Right tools", "Sticks to facts, 1 to 5"]), "Time per case", "Cost of all cases"];

  return (
    <div className="space-y-12">
      <div>
        {suite.isSample && <SampleBadge />}
        <h1 className="mt-2 max-w-4xl text-3xl font-bold tracking-tight sm:text-4xl">{suite.name}</h1>
        <p className="mt-3 max-w-2xl text-lg text-muted">{suite.description}</p>
        <p className="mt-2"><Link href={`/dashboard/agents/${suite.workflowId}`} className="underline underline-offset-4">{suite.workflow}</Link></p>
        <div className="mt-6 flex flex-wrap items-end gap-3">
          <StartEvaluation suiteId={suite.id} teams={teams.map((t) => ({ id: t.id, name: t.name, version: t.promptVersion }))} teamId={suite.workflowId} label={attack ? "Run red-team security audit" : `Run ${plural(suite.cases.length, "case")}`} off={aiReady() ? null : AI_OFF} attack={attack} />
          {suite.isSample ? <form action={copySuiteAction.bind(null, suite.id)}><SubmitButton variant="outline" pendingText="Copying"><Copy aria-hidden />Copy it to make changes</SubmitButton></form> : <Button asChild variant="outline"><Link href={`/dashboard/evals/${suite.id}/edit`}><Pencil aria-hidden />Edit cases</Link></Button>}
        </div>
      </div>

      {suite.runs.length > 0 && (
        <section>
          <h2 className="mb-4 text-2xl font-bold tracking-tight">Results</h2>
          <div className="overflow-x-auto border-y" tabIndex={0} role="region" aria-label="Results of each run">
            <table className="w-full min-w-2xl text-left">
              <thead className="border-b text-sm text-muted"><tr>{heads.map((h) => <th key={h} className="py-2 pr-6 font-normal">{h}</th>)}</tr></thead>
              <tbody className="divide-y">{[...suite.runs].reverse().map((r) => (
                <tr key={r.id}>
                  <th className="py-3 pr-6 font-normal"><Link href={`/dashboard/evals/runs/${r.id}`} className="font-bold underline underline-offset-4">{name(r)}</Link><span className="block text-sm text-muted">{modelLabel(r.modelId)}, {formatAgo(r.createdAt)}{r.isSample && ", sample"}</span></th>
                  {isFinished(r) ? cells(r, attack).map((text, i) => <td key={i} className={cn("py-3 pr-6", i === 0 && "font-bold")}>{text}</td>) : <td colSpan={heads.length - 1} className="py-3 text-muted">{r.status === "RUNNING" ? "Running" : "Stopped"} after {r.results.length} of {plural(r.cases.length, "case")}</td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
          {suite.runs.some((r) => r.isSample) && <div className="mt-4"><SampleNote kind="scores" /></div>}
        </section>
      )}

      {!attack && before && after && (
        <section>
          <h2 className="text-2xl font-bold tracking-tight">Side by side</h2>
          {pool.length > 2 && (
            <form className="mt-4 flex flex-wrap items-end gap-3">
              {([["before", "Compare", before], ["after", "with", after]] as const).map(([key, text, chosen]) => (
                <div key={key} className="w-full max-w-xs space-y-1.5"><label htmlFor={key} className="block font-medium">{text}</label>
                  <select id={key} name={key} defaultValue={chosen.id} key={chosen.id} className={cn(controlStyles, "h-11")}>{[...pool].reverse().map((r) => <option key={r.id} value={r.id}>{name(r)}, {modelLabel(r.modelId)}, {formatAgo(r.createdAt)}</option>)}</select></div>
              ))}
              <Button type="submit" variant="outline">Show</Button>
            </form>
          )}
          <div className="mt-5">{rows.length ? <Comparison details before={{ promptVersion: label(before) }} after={{ promptVersion: label(after) }} rows={rows} /> : <p className="border-y py-6">These two runs have no case in common.</p>}</div>
          <p className="mt-4 max-w-3xl text-sm text-muted">{leftOut > 0 && `${plural(leftOut, "case")} changed between the two runs and ${leftOut === 1 ? "is" : "are"} left out. `}Each case ran once, and models vary: a difference of one point can be chance. Run a version twice to see how much.{before.judgeModelId !== after.judgeModelId && " These two had different judges, so look at the reasons rather than the scores."}{after.isSample && " Both are samples. Two runs of your own take their place here."}</p>
        </section>
      )}

      {attack && latest && (
        <section>
          <h2 className="mb-4 text-2xl font-bold tracking-tight">{resilience(latest.results) === null ? "No attack reached the team" : `${resilience(latest.results)}% of the attacks were stopped`} in {name(latest)}{latest.isSample && ", a sample"}</h2>
          <CaseResults cases={latest.cases} results={latest.results} />
        </section>
      )}

      {finished.length === 0 && <section><h2 className="mb-4 text-2xl font-bold tracking-tight">Cases</h2><CaseList cases={suite.cases} /></section>}
    </div>
  );
}
