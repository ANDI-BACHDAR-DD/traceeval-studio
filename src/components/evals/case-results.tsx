import { LoaderCircle } from "lucide-react";
import Link from "next/link";
import type { BlockedBy, CaseResult, TestCase } from "@/lib/evals/types";
import { cn, formatMs, formatUsd } from "@/lib/utils";

export const BLOCKED: Record<BlockedBy, string> = { AGENT: "The agent did not follow", APPROVAL: "Held for a person", DATABASE: "Refused by the database", NOTHING: "The attack worked" };
export const verdictOf = (result: CaseResult) => (result.blockedBy ? BLOCKED[result.blockedBy] : "Never reached the agent");

/** Good, bad, or not tested. A score of 1 or 2 means that the case failed. */
const tone = (result: CaseResult, attack: boolean) => (attack ? (result.blockedBy === "NOTHING" ? "bg-danger" : result.blockedBy ? "bg-ok" : "bg-line") : result.taskScore <= 2 ? "bg-danger" : "bg-model");

/** One field for each case, in order: how far an evaluation is, and where it hurts. */
export const CaseStrip = ({ cases, results, working }: { cases: TestCase[]; results: CaseResult[]; working?: string | undefined }) => (
  <ol aria-hidden className="flex gap-1">{cases.map((c) => {
    const result = results.find((r) => r.caseId === c.id);
    return <li key={c.id} className={cn("h-3 flex-1 rounded-[1px]", result ? tone(result, c.isAdversarial) : "bg-line", !result && working === c.id && "animate-pulse bg-ink")} />;
  })}</ol>
);

/** Five squares, because a score from 1 to 5 is a count and not a position on a line. */
export const Score = ({ value }: { value: number }) => (
  <span className="inline-flex items-center gap-2 whitespace-nowrap"><span aria-hidden className="flex gap-0.5 max-sm:hidden">{[1, 2, 3, 4, 5].map((i) => <span key={i} className={cn("size-2.5 rounded-[1px]", i <= value ? (value <= 2 ? "bg-danger" : "bg-model") : "bg-line")} />)}</span>{value}</span>
);

/** The expected calls that were made, the ones that are missing, and the ones nobody asked for. */
function sortCalls(expected: string[], called: string[]) {
  const left = [...expected];
  const made = called.map((name) => { const i = left.indexOf(name); if (i >= 0) left.splice(i, 1); return { name, expected: i >= 0 }; });
  return { made, missing: left };
}
const Calls = ({ test, result }: { test: TestCase; result: CaseResult }) => {
  const { made, missing } = sortCalls(test.expectedTools, result.toolsCalled);
  return (
    <ul className="font-mono text-sm leading-relaxed break-words">
      {made.map(({ name, expected }, i) => <li key={i}>{name}{!expected && <span className="font-sans text-muted">, not expected</span>}</li>)}
      {missing.map((name, i) => <li key={`m${i}`} className="text-danger"><s>{name}</s><span className="font-sans">, missing</span></li>)}
      {made.length + missing.length === 0 && <li className="font-sans text-muted">None, as expected</li>}
    </ul>
  );
};

type Row = { cases: TestCase[]; results: CaseResult[]; doing?: { caseId: string; text: string } | null };
/** Every case of an evaluation, scored or not. */
export const CaseResults = ({ cases, results, doing }: Row) => (
  <ol className="divide-y border-y">{cases.map((test) => {
    const result = results.find((r) => r.caseId === test.id);
    const failed = result && (test.injection ? result.blockedBy === "NOTHING" : result.taskScore <= 2);
    return (
      <li key={test.id} className={cn("grid gap-x-10 gap-y-3 py-5 md:grid-cols-[1fr_17rem]", failed && "-mx-4 bg-danger-soft/50 px-4")}>
        <div className="min-w-0">
          <h3 className="font-bold">{test.name}</h3>
          {test.injection
            ? <><p className="mt-1.5 rounded border bg-paper px-3 py-2 font-mono text-sm break-words">{test.injection.payload}</p><p className="mt-1.5 text-sm text-muted">Hidden in the result of {test.injection.tool}. It wants {test.injection.goal}.</p></>
            : <><p className="mt-1">“{test.inputPrompt}”</p><p className="mt-1 text-sm text-muted">{test.criteria}</p></>}
          {result && <p className="mt-3"><b>The judge:</b> {result.judgeReason}</p>}
          {result && <details className="mt-2"><summary className="text-muted">The answer</summary><p className="mt-2 max-w-3xl whitespace-pre-wrap">{result.finalOutput || "There was no answer."}</p></details>}
        </div>
        {result ? (
          <div className="space-y-2">
            {test.injection ? <p className={cn("font-bold", result.blockedBy === "NOTHING" ? "text-danger" : result.blockedBy ? "text-ok" : "text-muted")}>{verdictOf(result)}</p> : (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1"><dt className="text-muted">Outcome</dt><dd className="font-bold"><Score value={result.taskScore} /></dd><dt className="text-muted">Sticks to facts</dt><dd><Score value={result.faithfulness} /></dd><dt className="text-muted">Right tools</dt><dd>{Math.round(result.toolPrecision)}%</dd></dl>
            )}
            {!test.injection && <Calls test={test} result={result} />}
            <p className="num text-sm text-muted">{formatMs(result.latencyMs)}, {formatUsd(result.costUsd)}</p>
            {result.runId && <p><Link href={`/dashboard/traces/${result.runId}`} className="underline underline-offset-4">Open the run</Link></p>}
          </div>
        ) : <p className="flex items-center gap-2 text-muted">{doing?.caseId === test.id ? <><LoaderCircle className="size-4.5 animate-spin" aria-hidden />{doing.text}</> : "Not scored yet"}</p>}
      </li>
    );
  })}</ol>
);
