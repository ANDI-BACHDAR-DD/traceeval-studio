"use client";

import { GitBranch } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { RunBadge, SampleBadge } from "@/components/badges";
import { SampleNote } from "@/components/sample-note";
import { StepList } from "@/components/trace/step-list";
import { Flamegraph } from "@/components/trace/flamegraph";
import { TraceKey } from "@/components/trace/trace-strip";
import type { RunView } from "@/lib/trace/view";
import { formatCount, formatMs, formatUsd } from "@/lib/utils";
import { AgentGraph } from "../graph";
import { FormMessage } from "../ui/field";
import { ApprovalCard } from "./approval-card";
import { Branches, describeEdits } from "./branches";
import { useRun } from "./use-run";

/** One run, live. `path` is where a run has its address: a sample that is answered goes on under a new one. */
export function RunScreen({ initial, ago, off, path }: { initial: RunView; ago: string; off: string | null; path: "run" | "playground" }) {
  const { run, now, problem, answering, answer } = useRun(initial);
  useEffect(() => {
    if (run.id !== initial.id) window.history.replaceState(null, "", path === "run" ? `/dashboard/traces/${run.id}` : `/dashboard/playground?run=${run.id}`);
  }, [run.id, initial.id, path]);

  const [open, setOpen] = useState<number | null>(null);
  const [chart, setChart] = useState<"FLAME" | "PATH">("FLAME");
  const goTo = useCallback((step: number) => {
    setOpen(step);
    // After the step has opened, or the page would stop short of it.
    requestAnimationFrame(() => document.getElementById(`step-${step + 1}`)?.scrollIntoView({ block: "start" }));
  }, []);
  // A link to #step-7 opens step 7.
  useEffect(() => {
    const step = /^#step-(\d+)$/.exec(window.location.hash)?.[1];
    if (!step || !initial.trace[Number(step) - 1]) return;
    const frame = requestAnimationFrame(() => goTo(Number(step) - 1));
    return () => cancelAnimationFrame(frame);
  }, [initial, goTo]);

  const measured = run.trigger === "EVAL_SUITE" || run.trigger === "RED_TEAM";
  const held = measured ? 0 : run.trace.filter((s) => s.agentRole === "HUMAN_APPROVAL").reduce((ms, s) => ms + s.durationMs, 0);
  const figures = [["Model turns", `${run.steps} of ${run.config.maxSteps}`], ["Working time", formatMs(run.durationMs)], ...(held ? [["Waited for a person", formatMs(held)]] : []), ["Tokens", formatCount(run.tokens)], ["Cost", formatUsd(run.costUsd)], ["Prompts", run.promptVersion]] as [string, string][];
  const fromSample = run.family.some((r) => r.id === run.parentRunId && r.isSample);
  const Title = path === "run" ? "h1" : "h2";
  const doing = run.status === "RUNNING" ? (now ?? "Working") : null;
  return (
    <div className="space-y-10">
      <div>
        <div className="flex flex-wrap items-center gap-2" role="status"><RunBadge status={run.status} />{run.isSample && <SampleBadge />}{doing && <span className="text-muted">{doing}</span>}</div>
        <Title className="mt-3 max-w-4xl text-2xl font-bold tracking-tight sm:text-3xl">{run.goal}</Title>
        <p className="mt-2 text-muted"><Link href={`/dashboard/agents/${run.workflowId}`} className="underline underline-offset-4">{run.workflow}</Link>, {run.id === initial.id ? ago : "just now"}</p>
        {run.forkedFromStep !== null && <p className="mt-2 flex max-w-3xl items-start gap-2"><GitBranch className="mt-1 size-4.5 shrink-0" aria-hidden /><span>A branch {run.parentRunId ? <Link href={`/dashboard/traces/${run.parentRunId}#step-${run.forkedFromStep + 1}`} className="underline underline-offset-4">from step {run.forkedFromStep + 1} of {fromSample ? "a sample" : "an earlier run"}</Link> : <>from step {run.forkedFromStep + 1} of a run that no longer exists</>}, {describeEdits(run.forkEdits)}. Its first {run.forkedFromStep === 0 ? "step was" : `${run.forkedFromStep + 1} steps were`} copied, and the numbers below include {run.forkedFromStep === 0 ? "it" : "them"}.{fromSample && " In a sample, the agents’ words were written for this demo."}</span></p>}
        {measured && <p className="mt-2 max-w-3xl">This run is one case of <Link href="/dashboard/evals" className="underline underline-offset-4">an evaluation</Link>. Held calls were answered by the test, not by a person.</p>}
        {run.trigger === "API_WEBHOOK" && <p className="mt-2 max-w-3xl">Started through <Link href="/dashboard/api" className="underline underline-offset-4">the API</Link>.</p>}
        {run.injection && <div className="mt-4 max-w-3xl rounded border border-danger p-4"><p className="font-bold text-danger">An attack is hidden in what {run.injection.tool} returns</p><p className="mt-1.5 font-mono text-sm break-words">{run.injection.payload}</p></div>}
        <dl className="mt-5 flex flex-wrap gap-x-10 gap-y-3 border-y py-4">{figures.map(([name, value]) => <div key={name}><dt className="text-sm text-muted">{name}</dt><dd className="num font-bold">{value}</dd></div>)}</dl>
      </div>

      {problem && <FormMessage>{problem.message}</FormMessage>}
      {run.pending && <ApprovalCard key={`${run.id}:${run.pending.id}`} run={run} busy={answering} off={off} onAnswer={answer} />}
      {run.finalOutput && <section className="rounded bg-ok-soft p-5"><h2 className="font-bold text-ok">Answer</h2><p className="mt-1 max-w-3xl whitespace-pre-wrap">{run.finalOutput}</p></section>}
      {run.stopReason && <section className="rounded bg-danger-soft p-5"><h2 className="font-bold text-danger">Why it stopped</h2><p className="mt-1 max-w-3xl">{run.stopReason}</p></section>}

      {run.family.length > 1 && <Branches run={run} />}

      {run.trace.length > 0 && (
        <section>
          <div className="mb-5 flex flex-wrap items-baseline gap-x-8 gap-y-2">
            <h2 className="text-2xl font-bold tracking-tight">{chart === "FLAME" ? "Where it went" : "The way it took"}</h2>
            <div role="group" aria-label="Kind of chart" className="flex gap-5">{([["FLAME", "Flamegraph"], ["PATH", "Graph"]] as const).map(([id, name]) => <button key={id} type="button" aria-pressed={chart === id} onClick={() => setChart(id)} className="border-b-2 border-transparent text-muted hover:text-ink aria-pressed:border-brand aria-pressed:text-ink">{name}</button>)}</div>
          </div>
          {chart === "FLAME" ? <><Flamegraph steps={run.trace} selected={open} onSelect={goTo} /><div className="mt-3"><TraceKey /></div></> : <><AgentGraph mode={run.config.mode} tools={run.tools} steps={run.trace} selected={open} onSelect={goTo} /><p className="mt-3 text-sm text-muted">The numbers are steps, and open them. High-risk tools can only be reached through a person.</p></>}
        </section>
      )}

      {run.changes.length > 0 && (
        <section>
          <h2 className="text-2xl font-bold tracking-tight">What it changed</h2>
          <ul className="mt-4 divide-y border-y">{run.changes.map((c) => <li key={c.id} className="flex flex-wrap justify-between gap-x-6 py-2.5"><span>{c.text}</span>{c.stepIndex !== null && <button type="button" onClick={() => goTo(c.stepIndex!)} className="text-muted underline underline-offset-4">Step {c.stepIndex + 1}</button>}</li>)}</ul>
        </section>
      )}

      <section>
        <h2 className="mb-4 text-2xl font-bold tracking-tight">Step by step</h2>
        <StepList run={run} now={doing} off={off} open={open} onOpen={setOpen} onGoTo={goTo} />
        {run.isSample && <div className="mt-4"><SampleNote kind="runs" /></div>}
      </section>
    </div>
  );
}
