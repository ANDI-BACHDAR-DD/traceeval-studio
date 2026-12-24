"use client";

import { Check, Pencil, X } from "lucide-react";
import { useId, useState } from "react";
import { fieldsOf, toArgs, valuesOf, type Values } from "@/lib/mcp/form";
import type { RunView } from "@/lib/trace/view";
import { cn } from "@/lib/utils";
import { ArgsFields } from "../tools/args-fields";
import { HoldingLine } from "../trace/holding-line";
import { Payload } from "../trace/payload";
import { Button } from "../ui/button";
import { controlStyles, Field, FormMessage } from "../ui/field";
import type { Reply, useRun } from "./use-run";

/** A call that has not happened yet, and the three things a person can do about it. */
export function ApprovalCard({ run, busy, off, onAnswer }: { run: RunView; busy: boolean; /** Why nobody can answer here. */ off: string | null; onAnswer: ReturnType<typeof useRun>["answer"] }) {
  const id = useId();
  const call = run.pending!;
  const fields = fieldsOf(run.pendingSchema, call.args);
  const [mode, setMode] = useState<"ASK" | "EDIT" | "REJECT">("ASK");
  const [values, setValues] = useState<Values>(() => valuesOf(fields, call.args));
  const [feedback, setFeedback] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);

  async function send(reply: Reply) {
    setErrors({});
    setMessage(null);
    const problem = await onAnswer(reply);
    if (!problem) return;
    setErrors(problem.fields ?? {});
    setMessage(problem.message);
  }
  function sendEdited() {
    const { args, errors: wrong } = toArgs(fields, values);
    if (Object.keys(wrong).length) return setErrors(wrong);
    void send({ decision: "EDIT_ARGS", args });
  }

  return (
    <section aria-label="Waiting for your answer" className="relative rounded border bg-paper pl-9">
      <HoldingLine state="WAITING" className="left-0 w-6 rounded-r-none" />
      <div className="p-5 sm:p-6">
        <h2 className="text-xl font-bold break-words sm:text-2xl">May the agent call {call.name}?</h2>
        <p className="mt-1 max-w-2xl">This tool is high risk, so the run stopped before calling it. Nothing has happened yet.{run.isSample && " This is a sample: it goes on in a copy that only you see."}</p>
        <div className="mt-5 max-w-3xl">
          {mode === "EDIT" ? <ArgsFields id={id} fields={fields} values={values} errors={errors} onChange={setValues} /> : <Payload label="What it wants to send" value={call.args} />}
        </div>
        {mode === "REJECT" && (
          <div className="mt-5 max-w-3xl">
            <Field id={`${id}-feedback`} label="Why not?" hint="The agent reads this and changes its plan.">
              {(p) => <textarea {...p} autoFocus value={feedback} onChange={(e) => setFeedback(e.target.value)} rows={3} maxLength={1000} placeholder="Ask the customer for a photo of the damage first." className={cn(controlStyles, "py-2.5")} />}
            </Field>
          </div>
        )}
        <div className="mt-5 flex flex-wrap gap-3">
          {mode === "ASK" && <>
            <Button disabled={busy || !!off} onClick={() => send({ decision: "APPROVE" })}><Check aria-hidden />{busy ? "Approving" : "Approve"}</Button>
            <Button variant="outline" disabled={busy || !!off} onClick={() => setMode("EDIT")}><Pencil aria-hidden />Change and approve</Button>
            <Button variant="outline" disabled={busy || !!off} onClick={() => setMode("REJECT")}><X aria-hidden />Reject</Button>
          </>}
          {mode === "EDIT" && <Button disabled={busy} onClick={sendEdited}>{busy ? "Approving" : "Approve with these values"}</Button>}
          {mode === "REJECT" && <Button disabled={busy || feedback.trim().length < 3} onClick={() => send({ decision: "REJECT", feedback })}>{busy ? "Rejecting" : "Reject the call"}</Button>}
          {mode !== "ASK" && <Button variant="outline" disabled={busy} onClick={() => { setMode("ASK"); setErrors({}); setMessage(null); }}>Back</Button>}
        </div>
        {(message ?? off) && <div className="mt-4 max-w-3xl">{message ? <FormMessage>{message}</FormMessage> : <p className="text-muted">{off}</p>}</div>}
      </div>
    </section>
  );
}
