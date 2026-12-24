"use client";

import { LoaderCircle, Play } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { RunView } from "@/lib/trace/view";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { controlStyles, Field, FormMessage } from "../ui/field";
import { RunScreen } from "./run-screen";
import { problemOf } from "./use-run";

type Team = { id: string; name: string; about: string; presets: { label: string; goal: string }[] };

export function Playground({ teams, chosen, running, ago, off }: { teams: Team[]; chosen: string; running: RunView | null; ago: string; off: string | null }) {
  const [teamId, setTeamId] = useState(chosen);
  const team = teams.find((t) => t.id === teamId) ?? teams[0]!;
  const [goal, setGoal] = useState(running?.goal ?? team.presets[0]?.goal ?? "");
  const [run, setRun] = useState(running);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function choose(id: string) {
    // A task that somebody typed is kept. A ready-made one belongs to its team.
    if (goal === "" || team.presets.some((p) => p.goal === goal)) setGoal(teams.find((t) => t.id === id)?.presets[0]?.goal ?? "");
    setTeamId(id);
  }
  async function start(event: FormEvent) {
    event.preventDefault();
    setStarting(true);
    setError(null);
    try {
      const response = await fetch("/api/runs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workflowId: team.id, goal }) });
      const problem = await problemOf(response);
      if (problem) return setError(problem.message);
      const { run: started } = (await response.json()) as { run: RunView };
      setRun(started);
      window.history.replaceState(null, "", `/dashboard/playground?run=${started.id}`);
    } catch {
      setError("The connection was lost. Check your network, then try again.");
    } finally {
      setStarting(false);
    }
  }

  return (
    <>
      <form onSubmit={start} className="grid gap-x-10 gap-y-6 border-y py-6 lg:grid-cols-[1fr_1.6fr]">
        <Field id="team" label="Team" hint={team.about}>
          {(p) => <select {...p} value={team.id} onChange={(e) => choose(e.target.value)} className={cn(controlStyles, "h-11")}>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
        </Field>
        <div>
          <Field id="goal" label="Task">{(p) => <textarea {...p} value={goal} onChange={(e) => setGoal(e.target.value)} rows={3} maxLength={4000} required className={cn(controlStyles, "py-2.5")} />}</Field>
          {team.presets.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Ready-made tasks">
              {team.presets.map((p) => <Button key={p.label} type="button" size="sm" variant="outline" aria-pressed={goal === p.goal} onClick={() => setGoal(p.goal)} className="font-normal aria-pressed:border-ink aria-pressed:bg-ground">{p.label}</Button>)}
            </div>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
            <Button type="submit" disabled={starting || !!off || goal.trim().length < 5}>{starting ? <><LoaderCircle className="animate-spin" aria-hidden />Starting</> : <><Play aria-hidden />Start the run</>}</Button>
            {off && <p className="text-muted">{off}</p>}
          </div>
          {error && <div className="mt-4"><FormMessage>{error}</FormMessage></div>}
        </div>
      </form>
      {run && <div className="mt-10"><RunScreen key={run.id} initial={run} ago={run === running ? ago : "just now"} off={off} path="playground" /></div>}
    </>
  );
}
