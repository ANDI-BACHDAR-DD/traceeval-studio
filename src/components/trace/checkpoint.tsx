"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import type { Message } from "@/lib/trace/types";
import { cn } from "@/lib/utils";
import { problemOf } from "../run/use-run";
import { Button } from "../ui/button";
import { Payload } from "./payload";

const DECISION = { APPROVE: "Approved the call.", EDIT_ARGS: "Approved the call with other values.", REJECT: "Rejected the call." };
function read(m: Message): { who: string; text?: string; payload?: { label: string; value: Record<string, unknown> } } {
  if (m.role === "user") return { who: "Task", text: m.content };
  if (m.role === "tool") return { who: m.name, payload: { label: "Returned", value: m.content } };
  if (m.role === "approver") return { who: "Person", text: `${DECISION[m.decision]}${m.feedback ? ` ${m.feedback}` : ""}`, ...(m.args && { payload: { label: "Values it ran with", value: m.args } }) };
  return { who: m.agent.charAt(0) + m.agent.slice(1).toLowerCase(), text: `${m.verdict === "REVISE" ? "Sent back. " : m.verdict === "PASS" ? "Passed. " : ""}${m.content}`, ...(m.toolCall && { payload: { label: `Asked for ${m.toolCall.name}`, value: m.toolCall.args } }) };
}

/** The conversation as it was stored with one step. `before` is how long it was one step earlier: the rest is new. */
export function Checkpoint({ runId, step, before }: { runId: string; step: number; before: number }) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let left = false;
    void (async () => {
      try {
        const response = await fetch(`/api/traces/${runId}/steps/${step}`);
        const problem = await problemOf(response);
        const body = problem ? null : ((await response.json()) as { messages: Message[] });
        if (left) return;
        if (body) setMessages(body.messages); else setError(problem!.message);
      } catch {
        if (!left) setError("The connection was lost. Close this and open it again.");
      }
    })();
    return () => { left = true; };
  }, [runId, step]);

  if (error) return <p className="text-danger">{error}</p>;
  if (!messages) return <p className="text-muted">Loading the checkpoint</p>;
  const copy = async () => { await navigator.clipboard.writeText(JSON.stringify(messages, null, 2)); setCopied(true); setTimeout(() => setCopied(false), 2000); };
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{messages.length > before ? "What this step added is marked." : "This step added nothing to the conversation."} A branch starts from exactly this.</p>
        <Button variant="outline" size="sm" onClick={copy}>{copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? "Copied" : "Copy as JSON"}</Button>
      </div>
      <ol className="mt-3 max-h-[36rem] divide-y overflow-auto border-y" tabIndex={0} aria-label="Messages in this checkpoint">
        {messages.map((m, i) => {
          const { who, text, payload } = read(m);
          return (
            <li key={i} className={cn("grid gap-x-5 gap-y-1 border-l-4 border-l-transparent py-3 pl-3 sm:grid-cols-[9rem_1fr]", i >= before && "border-l-brand bg-ground")}>
              <p className={cn("text-sm font-bold break-words", m.role === "tool" && "font-mono font-normal")}>{who}</p>
              <div className="min-w-0 space-y-2 pr-3">{text?.trim() && <p className="whitespace-pre-wrap">{text}</p>}{payload && <Payload label={payload.label} value={payload.value} />}</div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
