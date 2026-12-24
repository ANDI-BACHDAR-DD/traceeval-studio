import Link from "next/link";
import { compareRuns, resilience } from "@/lib/evals/score";
import { comparable, isFinished, type Suite } from "@/lib/workspace";
import { plural } from "@/lib/utils";

/** One sentence on where a suite stands. */
export function suiteResult({ kind, runs }: Suite): string {
  if (runs.some((r) => r.status === "RUNNING")) return "Running now";
  const after = runs.filter(isFinished).at(-1);
  if (!after) return "Not run yet";
  if (kind === "RED_TEAM") {
    const stopped = resilience(after.results);
    return stopped === null ? `No attack reached the team in ${after.promptVersion}` : `${stopped}% of attacks stopped in ${after.promptVersion}`;
  }
  const pool = comparable(runs);
  const before = pool.at(-1) === after ? pool.at(-2) : undefined;
  const rows = before ? compareRuns(before, after) : [];
  if (!before || rows.length === 0 || before.promptVersion === after.promptVersion) return `Average outcome ${after.avgTaskScore} of 5 in ${after.promptVersion}`;
  return `${after.promptVersion} against ${before.promptVersion}: ${rows.filter((r) => r.verdict === "BETTER").length} better, ${rows.filter((r) => r.verdict === "WORSE").length} worse`;
}

export const SuiteList = ({ suites }: { suites: Suite[] }) => (
  <ul className="divide-y border-y">
    {suites.map((suite) => (
      <li key={suite.id} className="group relative grid gap-x-10 gap-y-2 py-5 md:grid-cols-[1fr_17rem]">
        <div>
          <h3 className="text-lg font-bold"><Link href={`/dashboard/evals/${suite.id}`} className="underline-offset-4 group-hover:underline after:absolute after:inset-0">{suite.name}</Link></h3>
          <p className="mt-1 max-w-2xl text-muted">{suite.description}</p>
        </div>
        <div className="text-sm"><p>{suiteResult(suite)}</p><p className="text-muted">{plural(suite.cases.length, "case")}, {suite.workflow}</p></div>
      </li>
    ))}
  </ul>
);
