"use client";

import { GitBranch, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { MODELS } from "@/lib/agents/models";
import { forkPoint } from "@/lib/trace/fork";
import type { RunView } from "@/lib/trace/view";
import { cn } from "@/lib/utils";
import { problemOf } from "../run/use-run";
import { Button } from "../ui/button";
import { controlStyles, Field, FormMessage, Input } from "../ui/field";

/** Starts a new run from the end of one step, with whatever should be different this time. */
export function ForkPanel({ run, step, off, onGoTo }: { run: RunView; step: number; /** Why nobody can run anything here. */ off: string | null; onGoTo: (step: number) => void }) {
  const router = useRouter();
  const at = run.trace[step]!;
  const point = forkPoint(run.trace, step, run.config.mode);
  const planned = at.agentRole === "PLANNER" && at.status === "SUCCESS" ? (at.outputPayload.plan as string[]).join("\n") : null;
  const returned = at.agentRole === "MCP_TOOL" ? JSON.stringify(at.outputPayload, null, 2) : null;
  const turns = run.trace.slice(0, step + 1).filter((s) => s.modelId).length;
  // The usual reason to come back to a run that hit its limit.
  const [values, setValues] = useState({ output: planned ?? returned ?? "", executorPrompt: run.config.executorPrompt, verifierPrompt: run.config.verifierPrompt, modelId: run.config.modelId, maxSteps: String(turns >= run.config.maxSteps ? Math.min(30, turns + 4) : run.config.maxSteps) });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const set = (key: keyof typeof values) => (event: { target: { value: string } }) => setValues({ ...values, [key]: event.target.value });

  if (!point.ok) return (
    <p className="text-muted">{point.why}{point.instead !== undefined && <> <button type="button" onClick={() => onGoTo(point.instead!)} className="text-ink underline underline-offset-4">Go to step {point.instead + 1}</button></>}</p>
  );
  const call = (at.outputPayload.toolCall as { name?: string } | undefined)?.name;
  const next = {
    PLAN: "Then the planner is asked again.", ACT: "Then the executor thinks again.", VERIFY: "Then the verifier checks the answer again.", DECIDE: "The call then waits for you, so you can decide differently.",
    CALL: run.tools.find((t) => t.name === call)?.risk === "HIGH" ? `Then ${call} waits for your answer.` : `Then ${call} runs again.`,
  }[point.next];

  async function start(event: FormEvent) {
    event.preventDefault();
    const wrong: Record<string, string> = {};
    let output: Record<string, unknown> | undefined;
    if (planned !== null) output = { plan: values.output.split("\n").map((l) => l.trim()).filter(Boolean) };
    if (returned !== null) {
      try {
        const parsed: unknown = JSON.parse(values.output);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) output = parsed as Record<string, unknown>; else wrong.output = "Enter a JSON object, from { to }.";
      } catch { wrong.output = "This is not valid JSON."; }
    }
    if (!/^\d+$/.test(values.maxSteps.trim())) wrong.maxSteps = "Enter a whole number.";
    setErrors(wrong);
    setMessage(null);
    if (Object.keys(wrong).length) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/traces/${run.id}/fork`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step, executorPrompt: values.executorPrompt, ...(run.config.mode === "PLANNER_EXECUTOR_VERIFIER" && { verifierPrompt: values.verifierPrompt }), modelId: values.modelId, maxSteps: Number(values.maxSteps), ...(output && { output }) }),
      });
      const problem = await problemOf(response);
      if (problem) { setErrors(problem.fields ?? {}); setMessage(problem.fields ? "Check the marked fields." : problem.message); setBusy(false); return; }
      router.push(`/dashboard/traces/${((await response.json()) as { id: string }).id}`);
    } catch {
      setMessage("The connection was lost. Check your network, then try again.");
      setBusy(false);
    }
  }

  const area = (rows: number, mono = false) => ({ rows, className: cn(controlStyles, "py-2.5 leading-normal", mono && "font-mono text-sm") });
  return (
    <div>
      <p className="max-w-3xl">A branch keeps {step === 0 ? "this step" : `steps 1 to ${step + 1}`} and takes the shop back to how it was then. {next} This run stays as it is.</p>
      {!open ? <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2"><Button variant="outline" disabled={!!off} onClick={() => setOpen(true)}><GitBranch aria-hidden />Branch from here</Button>{off && <p className="text-muted">{off}</p>}</div> : (
        <form onSubmit={start} className="mt-4 max-w-3xl space-y-5" noValidate>
          <p className="text-muted">Change what should be different this time, or nothing at all.</p>
          {planned !== null && <Field id={`fork-output-${step}`} label="The plan" hint="One step per line." error={errors.output}>{(p) => <textarea {...p} value={values.output} onChange={set("output")} {...area(5)} />}</Field>}
          {returned !== null && <Field id={`fork-output-${step}`} label={`What ${at.toolName} returned`} hint="The agent will believe this. The shop itself does not change." error={errors.output}>{(p) => <textarea {...p} value={values.output} onChange={set("output")} spellCheck={false} {...area(10, true)} />}</Field>}
          <Field id={`fork-executor-${step}`} label={run.config.mode === "SINGLE_REACT" ? "Instructions" : "Executor’s instructions"} error={errors.executorPrompt}>{(p) => <textarea {...p} value={values.executorPrompt} onChange={set("executorPrompt")} {...area(9)} />}</Field>
          {run.config.mode === "PLANNER_EXECUTOR_VERIFIER" && <Field id={`fork-verifier-${step}`} label="Verifier’s instructions" error={errors.verifierPrompt}>{(p) => <textarea {...p} value={values.verifierPrompt} onChange={set("verifierPrompt")} {...area(4)} />}</Field>}
          <div className="grid gap-5 sm:grid-cols-2">
            <Field id={`fork-model-${step}`} label="Model" error={errors.modelId}>{(p) => <select {...p} value={values.modelId} onChange={set("modelId")} className={cn(controlStyles, "h-11")}>{Object.entries(MODELS).map(([id, m]) => <option key={id} value={id}>{m.label}</option>)}</select>}</Field>
            <Field id={`fork-limit-${step}`} label="Step limit" hint={`${turns} model ${turns === 1 ? "turn is" : "turns are"} used up to here.`} error={errors.maxSteps}>{(p) => <Input {...p} value={values.maxSteps} onChange={set("maxSteps")} inputMode="numeric" />}</Field>
          </div>
          {message && <FormMessage>{message}</FormMessage>}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={busy}>{busy ? <><LoaderCircle className="animate-spin" aria-hidden />Starting</> : <><GitBranch aria-hidden />Start the branch</>}</Button>
            <Button variant="outline" type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </form>
      )}
    </div>
  );
}
