import Link from "next/link";
import type { RunSummary } from "@/lib/workspace";
import { formatAgo, formatMs, formatUsd, plural } from "@/lib/utils";
import { RunBadge, SampleBadge } from "./badges";
import { TraceStrip } from "./trace/trace-strip";

export const RunList = ({ runs, showTeam = true }: { runs: RunSummary[]; showTeam?: boolean }) => (
  <ul className="divide-y border-y">
    {runs.map((run) => (
      <li key={run.id} className="group relative grid items-center gap-x-8 gap-y-3 py-5 md:grid-cols-[1fr_17rem]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><RunBadge status={run.status} />{run.isSample && <SampleBadge />}</div>
          <p className="mt-2 font-bold"><Link href={`/dashboard/traces/${run.id}`} className="underline-offset-4 group-hover:underline after:absolute after:inset-0">{run.goal}</Link></p>
          <p className="mt-1 text-sm text-muted">{showTeam && `${run.workflow}, `}{run.promptVersion}, {formatAgo(run.createdAt)}</p>
        </div>
        <div>
          <TraceStrip steps={run.trace} mini />
          <p className="num mt-2 text-sm text-muted">{plural(run.steps, "turn")}, {formatMs(run.durationMs)}, {formatUsd(run.costUsd)}</p>
        </div>
      </li>
    ))}
  </ul>
);
