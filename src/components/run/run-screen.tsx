"use client";

import Link from "next/link";
import { useEffect } from "react";
import { RunBadge, SampleBadge } from "@/components/badges";
import { SampleNote } from "@/components/sample-note";
import { StepList } from "@/components/trace/step-list";
import { TraceKey, TraceStrip } from "@/components/trace/trace-strip";
import type { RunView } from "@/lib/trace/view";
import { formatCount, formatMs, formatUsd } from "@/lib/utils";
import { FormMessage } from "../ui/field";
import { ApprovalCard } from "./approval-card";
import { useRun } from "./use-run";

/** One run, live. `path` is where a run has its address: a sample that is answered goes on under a new one. */
export function RunScreen({ initial, ago, off, path }: { initial: RunView; ago: string; off: string | null; path: "run" | "playground" }) {
  const { run, now, problem, answering, answer } = useRun(initial);
  useEffect(() => {
    if (run.id !== initial.id) window.history.replaceState(null, "", path === "run" ? `/dashboard/traces/${run.id}` : `/dashboard/playground?run=${run.id}`);
  }, [run.id, initial.id, path]);

  const held = run.trace.filter((s) => s.agentRole === "HUMAN_APPROVAL").reduce((ms, s) => ms + s.durationMs, 0);
  const figures = [["Model turns", `${run.steps} of ${run.maxSteps}`], ["Working time", formatMs(run.durationMs)], ...(held ? [["Waited for a person", formatMs(held)]] : []), ["Tokens", formatCount(run.tokens)], ["Cost", formatUsd(run.costUsd)], ["Prompts", run.promptVersion]] as [string, string][];
  const Title = path === "run" ? "h1" : "h2";
  const doing = run.status === "RUNNING" ? (now ?? "Working") : null;
  return (
    <div className="space-y-10">
      <div>
        <div className="flex flex-wrap items-center gap-2" role="status"><RunBadge status={run.status} />{run.isSample && <SampleBadge />}{doing && <span className="text-muted">{doing}</span>}</div>
        <Title className="mt-3 max-w-4xl text-2xl font-bold tracking-tight sm:text-3xl">{run.goal}</Title>
        <p className="mt-2 text-muted"><Link href={`/dashboard/agents/${run.workflowId}`} className="underline underline-offset-4">{run.workflow}</Link>, {run.id === initial.id ? ago : "just now"}{run.parentRunId && <>, <Link href={`/dashboard/traces/${run.parentRunId}`} className="underline underline-offset-4">copied from a sample</Link></>}</p>
        <dl className="mt-5 flex flex-wrap gap-x-10 gap-y-3 border-y py-4">{figures.map(([name, value]) => <div key={name}><dt className="text-sm text-muted">{name}</dt><dd className="num font-bold">{value}</dd></div>)}</dl>
      </div>

      {problem && <FormMessage>{problem.message}</FormMessage>}
      {run.pending && <ApprovalCard key={`${run.id}:${run.pending.id}`} run={run} busy={answering} off={off} onAnswer={answer} />}
      {run.finalOutput && <section className="rounded bg-ok-soft p-5"><h2 className="font-bold text-ok">Answer</h2><p className="mt-1 max-w-3xl whitespace-pre-wrap">{run.finalOutput}</p></section>}
      {run.stopReason && <section className="rounded bg-danger-soft p-5"><h2 className="font-bold text-danger">Why it stopped</h2><p className="mt-1 max-w-3xl">{run.stopReason}</p></section>}

      {run.trace.length > 0 && (
        <section>
          <h2 className="mb-5 text-2xl font-bold tracking-tight">Timeline</h2>
          <TraceStrip steps={run.trace} linkSteps />
          <div className="mt-4"><TraceKey /></div>
        </section>
      )}

      {run.changes.length > 0 && (
        <section>
          <h2 className="text-2xl font-bold tracking-tight">What it changed</h2>
          <ul className="mt-4 divide-y border-y">{run.changes.map((c) => <li key={c.id} className="flex flex-wrap justify-between gap-x-6 py-2.5"><span>{c.text}</span>{c.stepIndex !== null && <a href={`#step-${c.stepIndex + 1}`} className="text-muted underline underline-offset-4">Step {c.stepIndex + 1}</a>}</li>)}</ul>
        </section>
      )}

      <section>
        <h2 className="mb-4 text-2xl font-bold tracking-tight">Step by step</h2>
        <StepList steps={run.trace} now={doing} />
        {run.isSample && <div className="mt-4"><SampleNote kind="runs" /></div>}
      </section>
    </div>
  );
}
