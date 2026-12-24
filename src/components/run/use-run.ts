"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RunLine } from "@/lib/api";
import type { RunView } from "@/lib/trace/view";

type Problem = { message: string; fields?: Record<string, string> };
export type Reply = { decision: "APPROVE" } | { decision: "EDIT_ARGS"; args: Record<string, unknown> } | { decision: "REJECT"; feedback: string };

/** The API's own words for what went wrong, or null when all is well. */
export async function problemOf(response: Response): Promise<Problem | null> {
  if (response.ok) return null;
  const body = (await response.json().catch(() => null)) as { error?: Problem } | null;
  return body?.error ?? { message: "The server did not answer. Try again." };
}
const OFFLINE: Problem = { message: "The connection was lost. Check your network, then try again." };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const WHO = { PLANNER: "The planner writes a plan", EXECUTOR: "The executor is thinking", VERIFIER: "The verifier checks the answer" };

/**
 * A run on the page, up to date. As long as it is running, this asks the server to go on with it and reads the steps from
 * the response. If another tab is already doing that, it looks every two seconds instead.
 */
export function useRun(initial: RunView) {
  const [run, setRun] = useState(initial);
  const [now, setNow] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [answering, setAnswering] = useState(false);
  const reading = useRef(false);
  /** Counts up to make the effect below look again. */
  const [round, setRound] = useState(0);

  /** Reads one stream to its end. Each line is a JSON object. */
  const read = useCallback(async (response: Response) => {
    const stream = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "";
    for (;;) {
      const { value, done } = await stream.read();
      if (done) break;
      const lines = (rest + value).split("\n");
      rest = lines.pop()!;
      for (const text of lines) {
        const line = JSON.parse(text) as RunLine;
        if (line.type === "run") setRun(line.run);
        else if (line.type === "doing") setNow(line.retrying ? "The model is busy. Trying again" : line.what === "TOOL" ? `${line.tool} is running` : WHO[line.what]);
        else {
          setNow(null);
          setRun((r) => ({ ...r, ...line.run, trace: line.step && !r.trace.some((s) => s.stepIndex === line.step!.stepIndex) ? [...r.trace, line.step] : r.trace }));
        }
      }
    }
  }, []);

  const { id, status } = run;
  useEffect(() => {
    if (status !== "RUNNING" || reading.current) return;
    let left = false;
    void (async () => {
      reading.current = true;
      let failures = 0;
      while (!left && failures < 5) {
        try {
          const look = await fetch(`/api/runs/${id}`);
          const trouble = await problemOf(look);
          if (trouble) { setProblem(trouble); break; }
          const { run: latest } = (await look.json()) as { run: RunView };
          setRun(latest);
          if (latest.status !== "RUNNING") break;
          if (latest.busy) { setNow("Working"); await pause(2_000); continue; }
          const response = await fetch(`/api/runs/${id}/continue`, { method: "POST" });
          const refused = await problemOf(response);
          if (refused) { setProblem(refused); break; }
          await read(response);
          failures = 0;
        } catch {
          // The network, not the run: it goes on without us.
          if (++failures === 5) setProblem(OFFLINE);
          await pause(1_000 * failures);
        }
      }
      setNow(null);
      reading.current = false;
      if (left) setRound((n) => n + 1);
    })();
    return () => { left = true; };
  }, [id, status, round, read]);

  /** Answers the held call. Returns what was wrong with the answer, if anything. */
  const answer = async (reply: Reply): Promise<Problem | null> => {
    const callId = run.pending?.id;
    if (!callId || reading.current) return null;
    setAnswering(true);
    setProblem(null);
    reading.current = true;
    try {
      const response = await fetch(`/api/runs/${run.id}/approve`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callId, ...reply }) });
      const trouble = await problemOf(response);
      if (trouble) return trouble;
      await read(response);
      return null;
    } catch {
      return OFFLINE;
    } finally {
      reading.current = false;
      setAnswering(false);
      setNow(null);
      setRound((n) => n + 1);
    }
  };

  return { run, now, problem, answering, answer };
}
