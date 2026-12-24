import Link from "next/link";
import type { ForkEdit } from "@/lib/trace/types";
import type { Relative, RunView } from "@/lib/trace/view";
import { cn, formatMs, formatUsd, plural } from "@/lib/utils";
import { RunBadge, SampleBadge } from "../badges";
import { TraceStrip } from "../trace/trace-strip";

const EDIT: Record<ForkEdit, string> = { output: "what the step returned", executorPrompt: "the executor’s instructions", verifierPrompt: "the verifier’s instructions", modelId: "the model", maxSteps: "the step limit" };
const list = new Intl.ListFormat("en", { type: "conjunction" });
export const describeEdits = (edits: ForkEdit[]) => (edits.length ? `with a change to ${list.format(edits.map((e) => EDIT[e]))}` : "without a change");

/** The runs that share steps with this one, one below the other, to see what a different answer or instruction led to. */
export function Branches({ run }: { run: RunView }) {
  const longest = Math.max(...run.family.map((r) => r.durationMs), 1);
  // The page knows this run better than the list, which was made when the page was loaded.
  const now = (r: Relative): Relative => (r.id === run.id ? { ...r, status: run.status, outcome: run.finalOutput ?? run.stopReason, steps: run.steps, costUsd: run.costUsd, durationMs: run.durationMs, trace: run.trace } : r);
  return (
    <section>
      <h2 className="text-2xl font-bold tracking-tight">Branches</h2>
      <ol className="mt-4 divide-y border-y">
        {run.family.map(now).map((r) => {
          const here = r.id === run.id;
          const origin = r.forkedFromStep === null ? "The first run" : `From step ${r.forkedFromStep + 1}, ${describeEdits(r.forkEdits)}`;
          return (
            <li key={r.id} aria-current={here || undefined} className={cn("relative grid items-start gap-x-8 gap-y-3 border-l-4 border-l-transparent py-4 pr-4 pl-4 md:grid-cols-[1fr_17rem]", here ? "border-l-brand bg-ground" : "group")}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><RunBadge status={r.status} />{r.isSample && <SampleBadge />}{here && <span className="text-sm text-muted">You are here</span>}</div>
                <p className="mt-2 font-bold">{here ? origin : <Link href={`/dashboard/traces/${r.id}`} className="underline-offset-4 group-hover:underline after:absolute after:inset-0">{origin}</Link>}</p>
                {r.outcome && <p className="mt-1 line-clamp-3 max-w-2xl">{r.outcome}</p>}
              </div>
              <div>
                {/* All on one scale, so a longer run looks longer. */}
                <div style={{ width: `${Math.max(12, (r.durationMs / longest) * 100)}%` }}><TraceStrip steps={r.trace} mini /></div>
                <p className="num mt-2 text-sm text-muted">{plural(r.steps, "turn")}, {formatMs(r.durationMs)}, {formatUsd(r.costUsd)}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
