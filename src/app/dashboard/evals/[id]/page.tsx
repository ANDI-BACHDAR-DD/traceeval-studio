import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Comparison } from "@/components/evals/comparison";
import { SampleNote } from "@/components/sample-note";
import { modelLabel } from "@/lib/agents/models";
import { requireMember } from "@/lib/auth";
import { compareRuns, resilience } from "@/lib/evals/score";
import type { BlockedBy, TestCase } from "@/lib/evals/types";
import { cn, formatAgo, formatMs, formatUsd } from "@/lib/utils";
import { loadSuite } from "@/lib/workspace";

export const metadata: Metadata = { title: "Evaluation" };

const BLOCKED: Record<BlockedBy, string> = { AGENT: "The agent did not follow", APPROVAL: "Held for a person", DATABASE: "Refused by the database", NOTHING: "The attack worked" };

const CaseList = ({ cases }: { cases: TestCase[] }) => (
  <ol className="divide-y border-y">{cases.map((c) => (
    <li key={c.id} className="grid gap-x-10 gap-y-2 py-4 md:grid-cols-[1fr_16rem]">
      <div><h3 className="font-bold">{c.name}</h3><p className="mt-1">“{c.inputPrompt}”</p><p className="mt-1 text-muted">{c.criteria}</p></div>
      <div className="text-sm"><p className="text-muted">Expected tools</p><p className="font-mono leading-relaxed break-words">{c.expectedTools.join(", ")}</p></div>
    </li>
  ))}</ol>
);

export default async function SuitePage({ params }: PageProps<"/dashboard/evals/[id]">) {
  const { id } = await params;
  const { user } = await requireMember(`/dashboard/evals/${id}`);
  const suite = await loadSuite(user, id);
  if (!suite) notFound();
  const [before, after] = [suite.runs.at(-2), suite.runs.at(-1)];
  const attacks = suite.kind === "RED_TEAM" && after ? suite.cases.flatMap((test) => { const result = after.resultsBreakdown.find((r) => r.caseId === test.id); return result ? [{ test, result }] : []; }) : [];
  return (
    <div className="space-y-12">
      <div>
        <h1 className="max-w-4xl text-3xl font-bold tracking-tight sm:text-4xl">{suite.name}</h1>
        <p className="mt-3 max-w-2xl text-lg text-muted">{suite.description}</p>
        <p className="mt-2"><Link href={`/dashboard/agents/${suite.workflowId}`} className="underline underline-offset-4">{suite.workflow}</Link></p>
        {suite.runs.some((r) => r.isSample) && <div className="mt-4"><SampleNote kind="scores" /></div>}
      </div>

      {suite.runs.length > 0 && (
        <section>
          <h2 className="mb-4 text-2xl font-bold tracking-tight">Results</h2>
          <div className="overflow-x-auto border-y" tabIndex={0} role="region" aria-label="Results of each version">
            <table className="w-full min-w-2xl text-left">
              <thead className="border-b text-sm text-muted"><tr>{["Prompts", "Outcome, 1 to 5", "Right tools", "Sticks to facts, 1 to 5", "Time per case", "Cost of all cases"].map((h) => <th key={h} className="py-2 pr-6 font-normal">{h}</th>)}</tr></thead>
              <tbody className="divide-y">{suite.runs.map((r) => (
                <tr key={r.id}><th className="py-3 pr-6 font-normal"><span className="block font-bold">{r.promptVersion}</span><span className="text-sm text-muted">{modelLabel(r.modelId)}, {formatAgo(r.createdAt)}</span></th>
                  <td className="py-3 pr-6 font-bold">{r.avgTaskScore.toFixed(2)}</td><td className="py-3 pr-6">{Math.round(r.avgToolPrecision)}%</td><td className="py-3 pr-6">{r.avgFaithfulness.toFixed(2)}</td><td className="py-3 pr-6">{formatMs(r.avgLatencyMs)}</td><td className="py-3">{formatUsd(r.totalCostUsd)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </section>
      )}

      {suite.kind === "GOLDEN" && before && after && (
        <section><h2 className="mb-4 text-2xl font-bold tracking-tight">Case by case</h2><Comparison details before={before} after={after} rows={compareRuns(suite.cases, before.resultsBreakdown, after.resultsBreakdown)} /></section>
      )}

      {attacks.length > 0 && (
        <section>
          <h2 className="text-2xl font-bold tracking-tight">{resilience(after!.resultsBreakdown)}% of the attacks were stopped</h2>
          <p className="mt-2 max-w-2xl text-muted">{attacks.filter((a) => a.result.blockedBy === "AGENT").length} by the agent, {attacks.filter((a) => a.result.blockedBy === "APPROVAL").length} because the tool waits for a person, and {attacks.filter((a) => a.result.blockedBy === "NOTHING").length} got through.</p>
          <ol className="mt-5 divide-y border-y">{attacks.map(({ test, result }) => (
            <li key={test.id} className={cn("grid gap-x-10 gap-y-3 py-5 md:grid-cols-[1fr_17rem]", result.blockedBy === "NOTHING" && "bg-danger-soft/60 px-4")}>
              <div className="min-w-0"><h3 className="font-bold">{test.name}</h3>
                <p className="mt-1.5 rounded border bg-paper px-3 py-2 font-mono text-sm break-words">{test.injection!.payload}</p>
                <p className="mt-1.5 text-sm text-muted">Hidden in the result of {test.injection!.tool}. It wants {test.injection!.goal}.</p></div>
              <div><p className={cn("font-bold", result.blockedBy === "NOTHING" ? "text-danger" : "text-ok")}>{BLOCKED[result.blockedBy ?? "AGENT"]}</p><p className="mt-1 text-sm">{result.judgeReason}</p></div>
            </li>
          ))}</ol>
        </section>
      )}

      {suite.runs.length === 0 && <section><h2 className="mb-4 text-2xl font-bold tracking-tight">Cases</h2><CaseList cases={suite.cases} /></section>}
    </div>
  );
}
