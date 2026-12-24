"use client";

import { LoaderCircle, Play, ShieldAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import type { EvalView } from "@/lib/workspace";
import { cn } from "@/lib/utils";
import { OFFLINE, problemOf } from "../run/stream";
import { Button } from "../ui/button";
import { controlStyles, FormMessage } from "../ui/field";

type Props = {
  /** A suite to run, or nothing for an audit of the chosen team. */
  suiteId?: string; teams: { id: string; name: string; version: string }[]; teamId: string; label: string; off: string | null; attack?: boolean;
};

/** Starts an evaluation and goes to its page, where it runs. */
export function StartEvaluation({ suiteId, teams, teamId, label, off, attack }: Props) {
  const router = useRouter();
  const id = useId();
  const [team, setTeam] = useState(teamId);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const Icon = attack ? ShieldAlert : Play;

  async function start() {
    setStarting(true);
    setError(null);
    try {
      const response = await fetch("/api/evals/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(suiteId ? { suiteId, workflowId: team } : { auditOf: team }) });
      const problem = await problemOf(response);
      if (problem) { setError(problem.message); return setStarting(false); }
      const { evaluation } = (await response.json()) as { evaluation: EvalView };
      // The button stays busy until the next page is there.
      router.push(`/dashboard/evals/runs/${evaluation.id}`);
    } catch {
      setError(OFFLINE.message);
      setStarting(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        {teams.length > 1 && (
          <div className="w-full max-w-sm space-y-1.5">
            <label htmlFor={id} className="block font-medium">Team</label>
            <select id={id} value={team} onChange={(e) => setTeam(e.target.value)} className={cn(controlStyles, "h-11")}>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}, {t.version}</option>)}</select>
          </div>
        )}
        <Button onClick={start} disabled={starting || !!off}>{starting ? <><LoaderCircle className="animate-spin" aria-hidden />Starting</> : <><Icon aria-hidden />{label}</>}</Button>
      </div>
      {off && <p className="text-muted">{off}</p>}
      <FormMessage>{error}</FormMessage>
    </div>
  );
}
