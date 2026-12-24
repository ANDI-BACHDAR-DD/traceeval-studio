"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { EvalLine } from "@/lib/api";
import type { EvalView } from "@/lib/workspace";
import { OFFLINE, pause, problemOf, readLines, type Problem } from "../run/stream";

export type Doing = { caseId: string; runId: string | null; text: string };

/**
 * An evaluation on the page, up to date. While it runs, this asks the server to go on with it, again and again until all
 * cases are scored. If another tab already does that, it looks every three seconds instead.
 */
export function useEvaluation(initial: EvalView) {
  const [evaluation, setEvaluation] = useState(initial);
  const [doing, setDoing] = useState<Doing | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const reading = useRef(false);
  /** Set by "go on": the server still says that it is stopped, until it is asked to continue. */
  const waking = useRef(false);
  /** Closes the stream that is being read. The server finishes its step without a reader. */
  const stream = useRef<AbortController | null>(null);
  const [round, setRound] = useState(0);
  const { id, status } = evaluation;

  const read = useCallback((response: Response) => readLines<EvalLine>(response, (line) => {
    if (line.type === "evaluation") setEvaluation(line.evaluation);
    else if (line.type === "result") {
      setDoing(null);
      setEvaluation((e) => ({ ...e, results: [...e.results.filter((r) => r.caseId !== line.result.caseId), line.result] }));
    } else setDoing({ caseId: line.caseId, runId: line.runId, text: line.retrying ? "The model is busy. Trying again" : line.doing === "JUDGING" ? "The judge reads it" : "The team works on it" });
  }), []);

  useEffect(() => {
    if (status !== "RUNNING" || reading.current) return;
    let left = false;
    void (async () => {
      reading.current = true;
      let failures = 0;
      while (!left && failures < 5) {
        try {
          const look = await fetch(`/api/evals/runs/${id}`);
          const trouble = await problemOf(look);
          if (trouble) { setProblem(trouble); break; }
          const { evaluation: latest } = (await look.json()) as { evaluation: EvalView };
          setEvaluation(waking.current ? { ...latest, status: "RUNNING", stopReason: null } : latest);
          if (latest.status !== "RUNNING" && !waking.current) break;
          if (latest.busy) { await pause(3_000); continue; }
          waking.current = false;
          const response = await fetch(`/api/evals/runs/${id}/continue`, { method: "POST", signal: (stream.current = new AbortController()).signal });
          const refused = await problemOf(response);
          if (refused) { setProblem(refused); break; }
          await read(response);
          failures = 0;
        } catch {
          if (left) break;
          // The network, not the evaluation: the server goes on with it.
          if (++failures === 5) setProblem(OFFLINE);
          await pause(1_000 * failures);
        }
      }
      setDoing(null);
      reading.current = false;
      if (left) setRound((n) => n + 1);
    })();
    return () => { left = true; };
  }, [id, status, round, read]);

  /** Stops after the step it is at. */
  const stop = async () => {
    const response = await fetch(`/api/evals/runs/${id}/stop`, { method: "POST" }).catch(() => null);
    const trouble = response ? await problemOf(response) : OFFLINE;
    if (trouble) return setProblem(trouble);
    setEvaluation(((await response!.json()) as { evaluation: EvalView }).evaluation);
    stream.current?.abort();
  };
  /** Goes on with one that was stopped. The effect above does the rest. */
  const resume = () => { waking.current = true; setProblem(null); setEvaluation((e) => ({ ...e, status: "RUNNING", stopReason: null })); };

  return { evaluation, doing, problem, stop, resume };
}
