"use client";

import Link from "next/link";
import { useActionState, useState, useTransition, type FormEvent } from "react";
import { deleteTeamAction, saveTeamAction } from "@/app/dashboard/agents/actions";
import type { TeamInput } from "@/lib/agents/team";
import type { FormState } from "@/lib/form";
import type { RiskLevel } from "@/lib/mcp/tools";
import { cn } from "@/lib/utils";
import { RiskBadge } from "./badges";
import { Button } from "./ui/button";
import { controlStyles, Field, FormMessage, Input } from "./ui/field";

const area = (rows: number) => ({ rows, className: cn(controlStyles, "py-2.5 leading-normal") });
type Tool = { name: string; server: string; description: string; risk: RiskLevel };

export function TeamForm({ id, team, tools, models }: { id: string; team: TeamInput; tools: Tool[]; models: { id: string; label: string; note: string }[] }) {
  const [state, save, saving] = useActionState<FormState, FormData>(saveTeamAction.bind(null, id), {});
  const [mode, setMode] = useState(team.orchestrationMode);
  const [model, setModel] = useState(team.modelId);
  const [sure, setSure] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, startDeleting] = useTransition();
  const [, startSaving] = useTransition();
  const error = (field: string) => state.fields?.[field];
  const isTeam = mode === "PLANNER_EXECUTOR_VERIFIER";
  // Not <form action>: React would empty the form after a save that failed.
  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); const data = new FormData(event.currentTarget); startSaving(() => save(data)); };

  return (
    <>
      <form onSubmit={submit} className="mt-8 max-w-3xl space-y-12" noValidate>
        <section className="space-y-5">
          <Field id="name" label="Name" error={error("name")}>{(p) => <Input {...p} defaultValue={team.name} maxLength={120} />}</Field>
          <Field id="description" label="Description" error={error("description")}>{(p) => <textarea {...p} defaultValue={team.description} {...area(2)} />}</Field>
        </section>

        <section className="space-y-5">
          <h2 className="text-2xl font-bold tracking-tight">Agents</h2>
          <Field id="orchestrationMode" label="How it works" hint={isTeam ? "The planner writes a plan, the executor works with tools, and the verifier checks the answer against what they returned." : "Thinks, calls a tool, reads the result, and repeats until it can answer. Nobody checks the answer."}>
            {(p) => <select {...p} value={mode} onChange={(e) => setMode(e.target.value as TeamInput["orchestrationMode"])} className={cn(controlStyles, "h-11")}><option value="PLANNER_EXECUTOR_VERIFIER">Planner, executor and verifier</option><option value="SINGLE_REACT">One agent</option></select>}
          </Field>
          {/* Hidden, not removed, so switching back and forth loses nothing. */}
          <div hidden={!isTeam}><Field id="plannerPrompt" label="Planner’s instructions" error={error("plannerPrompt")}>{(p) => <textarea {...p} defaultValue={team.plannerPrompt} {...area(5)} />}</Field></div>
          <Field id="executorPrompt" label={isTeam ? "Executor’s instructions" : "Instructions"} error={error("executorPrompt")}>{(p) => <textarea {...p} defaultValue={team.executorPrompt} {...area(16)} />}</Field>
          <div hidden={!isTeam}><Field id="verifierPrompt" label="Verifier’s instructions" error={error("verifierPrompt")}>{(p) => <textarea {...p} defaultValue={team.verifierPrompt} {...area(5)} />}</Field></div>
        </section>

        <section className="space-y-5">
          <h2 className="text-2xl font-bold tracking-tight">Model and limits</h2>
          <Field id="modelId" label="Model" hint={models.find((m) => m.id === model)?.note} error={error("modelId")}>{(p) => <select {...p} value={model} onChange={(e) => setModel(e.target.value)} className={cn(controlStyles, "h-11")}>{models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>}</Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field id="temperature" label="Temperature" hint="0 repeats itself, 2 surprises." error={error("temperature")}>{(p) => <Input {...p} defaultValue={team.temperature} inputMode="decimal" />}</Field>
            <Field id="maxSteps" label="Step limit" hint="How many times a model may answer in one run." error={error("maxSteps")}>{(p) => <Input {...p} defaultValue={team.maxSteps} inputMode="numeric" />}</Field>
          </div>
        </section>

        <fieldset>
          <legend className="text-2xl font-bold tracking-tight">Tools</legend>
          <p className="mt-1 text-muted">The executor sees only the tools you tick. High-risk ones wait for a person each time.</p>
          <ul className="mt-4 divide-y border-y">
            {tools.map((tool) => (
              <li key={tool.name}><label className="flex cursor-pointer items-start gap-3.5 py-3 hover:bg-ground">
                <input type="checkbox" name="enabledTools" value={tool.name} defaultChecked={team.enabledTools.includes(tool.name)} className="mt-1 size-5 shrink-0 accent-brand" />
                <span className="min-w-0 flex-1"><span className="font-mono break-words">{tool.name}</span><span className="block text-sm text-muted">{tool.description}</span></span>
                <RiskBadge risk={tool.risk} />
              </label></li>
            ))}
          </ul>
        </fieldset>

        <div className="space-y-4">
          <FormMessage>{state.error}</FormMessage>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={saving}>{saving ? "Saving" : "Save team"}</Button>
            <Button asChild variant="outline"><Link href={`/dashboard/agents/${id}`}>Cancel</Link></Button>
          </div>
        </div>
      </form>

      <section className="mt-14 max-w-3xl border-t pt-6">
        <h2 className="text-xl font-bold">Delete this team</h2>
        <p className="mt-1 text-muted">Its runs, evaluations and their results are deleted with it. This cannot be undone.</p>
        <div className="mt-4 flex flex-wrap gap-3">
          {sure
            ? <><Button disabled={deleting} className="bg-danger hover:bg-danger hover:brightness-90" onClick={() => startDeleting(async () => { setDeleteError((await deleteTeamAction(id)).error ?? null); })}>{deleting ? "Deleting" : "Delete team and runs"}</Button><Button variant="outline" disabled={deleting} onClick={() => setSure(false)}>Keep it</Button></>
            : <Button variant="outline" onClick={() => setSure(true)}>Delete team</Button>}
        </div>
        {deleteError && <div className="mt-4"><FormMessage>{deleteError}</FormMessage></div>}
      </section>
    </>
  );
}
