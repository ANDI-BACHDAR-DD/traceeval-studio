import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import type { compareRuns, Verdict } from "@/lib/evals/score";
import { Fragment } from "react";
import { cn, formatMs, formatUsd } from "@/lib/utils";

type Row = ReturnType<typeof compareRuns>[number];
type Run = { promptVersion: string };

const VERDICT: Record<Verdict, { text: string; icon: typeof ArrowUp; className: string }> = {
  BETTER: { text: "Better", icon: ArrowUp, className: "text-ok" }, WORSE: { text: "Worse", icon: ArrowDown, className: "text-danger" }, SAME: { text: "Same", icon: Minus, className: "text-muted" },
};

/** Five squares, because a score from 1 to 5 is a count and not a position on a line. */
const Score = ({ value }: { value: number }) => (
  <span className="inline-flex items-center gap-2 whitespace-nowrap"><span aria-hidden className="flex gap-0.5 max-sm:hidden">{[1, 2, 3, 4, 5].map((i) => <span key={i} className={cn("size-2.5 rounded-[1px]", i <= value ? (value <= 2 ? "bg-danger" : "bg-model") : "bg-line")} />)}</span>{value}</span>
);

/** Two versions of a team on the same cases. With `details`, each row also has the judge's reasons, time and cost. */
export function Comparison({ before, after, rows, details }: { before: Run; after: Run; rows: Row[]; details?: boolean }) {
  const count = (verdict: Verdict) => rows.filter((r) => r.verdict === verdict).length;
  return (
    <div>
      <p className="text-lg"><strong>{count("BETTER")}</strong> of {rows.length} cases are better in {after.promptVersion}, <strong>{count("WORSE")}</strong> {count("WORSE") === 1 ? "is" : "are"} worse{count("SAME") > 0 && <>, <strong>{count("SAME")}</strong> {count("SAME") === 1 ? "is" : "are"} the same</>}.</p>
      <div className="mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label="Comparison of each case">
        <table className="w-full text-left sm:min-w-2xl">
          <thead className="border-b text-sm text-muted"><tr><th className="py-2 pr-4 font-normal">Case</th><th className="py-2 pr-4 font-normal sm:pr-6"><span className="max-sm:sr-only">Outcome, </span>{before.promptVersion}</th><th className="py-2 pr-4 font-normal sm:pr-6"><span className="max-sm:sr-only">Outcome, </span>{after.promptVersion}</th><th className="py-2 pr-6 font-normal max-sm:hidden">Right tools</th><th className="py-2 font-normal">Change</th></tr></thead>
          <tbody className="divide-y">
            {rows.map(({ test, before: a, after: b, verdict }) => {
              const { text, icon: Icon, className } = VERDICT[verdict];
              const reasons = <><p className="mt-1 max-w-xl text-sm text-muted">{test.criteria}</p><p className="mt-2 max-w-xl text-sm"><b>{before.promptVersion}:</b> {a.judgeReason}<br /><b>{after.promptVersion}:</b> {b.judgeReason}</p></>;
              return (
                <Fragment key={test.id}>
                <tr className={cn("align-top", verdict === "WORSE" && "bg-danger-soft/50", details && "max-sm:border-b-0")}>
                  <td className="py-3 pr-4"><span className="font-bold">{test.name}</span>
                    {details && <div className="max-sm:hidden">{reasons}</div>}
                  </td>
                  <td className="py-3 pr-4 sm:pr-6"><Score value={a.taskScore} />{details && <Costs ms={a.latencyMs} usd={a.costUsd} />}</td>
                  <td className="py-3 pr-4 sm:pr-6"><Score value={b.taskScore} />{details && <Costs ms={b.latencyMs} usd={b.costUsd} />}</td>
                  <td className="num py-3 pr-6 whitespace-nowrap max-sm:hidden">{Math.round(a.toolPrecision)}% to {Math.round(b.toolPrecision)}%</td>
                  <td className={cn("py-3 font-bold", className)}><span className="flex items-center gap-1.5"><Icon className="size-4" strokeWidth={3} aria-hidden />{text}</span></td>
                </tr>
                {/* On a phone the first column is too narrow for sentences, so they get a row of their own. */}
                {details && <tr className={cn("sm:hidden", verdict === "WORSE" && "bg-danger-soft/50")}><td colSpan={5} className="pb-4">{reasons}</td></tr>}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const Costs = ({ ms, usd }: { ms: number; usd: number }) => <span className="num mt-1 block text-sm text-muted">{formatMs(ms)}, {formatUsd(usd)}</span>;
