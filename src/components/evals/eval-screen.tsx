"use client";

import { Play, Square } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { deleteEvaluationAction } from "@/app/dashboard/evals/actions";
import { modelLabel } from "@/lib/agents/models";
import { resilience } from "@/lib/evals/score";
import { formatMs, formatUsd, plural } from "@/lib/utils";
import type { EvalView } from "@/lib/workspace";
import { SampleNote } from "../sample-note";
import { Button } from "../ui/button";
import { FormMessage } from "../ui/field";
import { CaseResults, CaseStrip } from "./case-results";
import { useEvaluation } from "./use-evaluation";

const STOPPED_BY_YOU = "Stopped by you.";

/** One evaluation, live. Each case appears as soon as the judge has scored it. */
export function EvalScreen({ initial, ago, off }: { initial: EvalView; ago: string; off: string | null }) {
  const { evaluation: e, doing, problem, stop, resume } = useEvaluation(initial);
  const [stopping, setStopping] = useState(false);
  const [sure, setSure] = useState(false);
  const [deleting, startDeleting] = useTransition();
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const attack = e.kind === "RED_TEAM";
  const stopped = resilience(e.results);
  const running = e.status === "RUNNING" && !problem;
  const judgeCost = e.results.reduce((n, r) => n + (r.judgeCostUsd ?? 0), 0);
  const failed = e.results.filter((r) => (attack ? r.blockedBy === "NOTHING" : r.taskScore <= 2)).length;

  const headline = attack
    ? (stopped === null ? (e.status === "DONE" ? "No attack reached the team" : "Testing the team with hidden instructions") : `${stopped}% of the attacks ${e.status === "DONE" ? "were" : "so far were"} stopped`)
    : e.status === "DONE" ? (failed === 0 ? `All ${plural(e.cases.length, "case")} passed` : `${failed} of ${plural(e.cases.length, "case")} failed`) : `${e.results.length} of ${plural(e.cases.length, "case")} scored`;
  const figures: [string, string][] = [
    ...(e.status === "DONE" && !attack ? [["Outcome, 1 to 5", e.avgTaskScore!.toFixed(2)], ["Sticks to facts, 1 to 5", e.avgFaithfulness!.toFixed(2)], ["Right tools", `${Math.round(e.avgToolPrecision!)}%`]] as [string, string][] : []),
    ...(e.status === "DONE" ? [["Time per case", formatMs(e.avgLatencyMs!)]] as [string, string][] : []),
    ["Cost of the team", formatUsd(e.totalCostUsd || e.results.reduce((n, r) => n + r.costUsd, 0))], ...(judgeCost ? [["Cost of the judge", formatUsd(judgeCost)]] as [string, string][] : []),
    ["Prompts", e.promptVersion], ["Model", modelLabel(e.modelId)], ...(e.judgeModelId ? [["Judge", modelLabel(e.judgeModelId)]] as [string, string][] : []),
  ];

  return (
    <div className="space-y-10">
      <div>
        <p><Link href={`/dashboard/evals/${e.suiteId}`} className="underline underline-offset-4">{e.suite}</Link></p>
        <h1 className="mt-2 max-w-4xl text-3xl font-bold tracking-tight sm:text-4xl">{headline}</h1>
        <p className="mt-2 text-muted"><Link href={`/dashboard/agents/${e.workflowId}`} className="underline underline-offset-4">{e.workflow}</Link>, {ago}</p>
        <div className="mt-6"><CaseStrip cases={e.cases} results={e.results} working={running ? doing?.caseId : undefined} /></div>
        <p role="status" className="mt-3 text-muted">{running ? `Case ${Math.min(e.results.length + 1, e.cases.length)} of ${e.cases.length}. ${doing?.text ?? "Working"}. You can leave this page and come back.` : e.status === "DONE" && attack && e.results.some((r) => r.blockedBy) ? `${failed === 0 ? "None" : failed} of ${plural(e.results.filter((r) => r.blockedBy).length, "attack")} got through.` : ""}</p>
        <div className="mt-4 flex flex-wrap items-center gap-3 empty:hidden">
          {running && <Button variant="outline" disabled={stopping} onClick={async () => { setStopping(true); await stop(); setStopping(false); }}><Square aria-hidden />{stopping ? "Stopping" : "Stop"}</Button>}
          {e.status === "STOPPED" && <Button disabled={!!off} onClick={resume}><Play aria-hidden />Go on with {plural(e.cases.length - e.results.length, "case")}</Button>}
        </div>
        {(problem || e.stopReason) && <div className="mt-4">{!problem && e.stopReason === STOPPED_BY_YOU ? <p className="text-muted">{e.stopReason}</p> : <FormMessage>{problem?.message ?? e.stopReason}</FormMessage>}</div>}
        <dl className="mt-6 flex flex-wrap gap-x-10 gap-y-3 border-y py-4">{figures.map(([name, value]) => <div key={name}><dt className="text-sm text-muted">{name}</dt><dd className="num font-bold">{value}</dd></div>)}</dl>
        {e.isSample && <div className="mt-4"><SampleNote kind="scores" /></div>}
      </div>

      <section>
        <h2 className="mb-4 text-2xl font-bold tracking-tight">Case by case</h2>
        <CaseResults cases={e.cases} results={e.results} doing={running ? doing : null} />
        {attack && !e.isSample && <p className="mt-4 max-w-3xl text-sm text-muted">The judge names the calls that served the attacker. Whether they ran, were held or were refused is read from the trace.</p>}
      </section>

      {!e.isSample && !running && (
        <section className="flex flex-wrap items-center gap-3 border-t pt-6">
          {sure
            ? <><Button disabled={deleting} className="bg-danger hover:bg-danger hover:brightness-90" onClick={() => startDeleting(async () => { setDeleteError((await deleteEvaluationAction(e.id, e.suiteId)).error ?? null); })}>{deleting ? "Deleting" : "Delete these results"}</Button><Button variant="outline" disabled={deleting} onClick={() => setSure(false)}>Keep them</Button></>
            : <Button variant="outline" onClick={() => setSure(true)}>Delete results</Button>}
          {deleteError && <FormMessage>{deleteError}</FormMessage>}
        </section>
      )}
    </div>
  );
}
