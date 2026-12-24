"use client";

import { Bot, Check, ChevronDown, ClipboardList, Hand, LoaderCircle, Pencil, ShieldCheck, TriangleAlert, Wrench, X, type LucideIcon } from "lucide-react";
import { modelLabel } from "@/lib/agents/models";
import type { RunView, StepView } from "@/lib/trace/view";
import { cn, formatCount, formatMs, formatUsd } from "@/lib/utils";
import { Checkpoint } from "./checkpoint";
import { ForkPanel } from "./fork-panel";
import { Payload } from "./payload";

type View = { icon: LucideIcon; tone: string; title: string; text?: string };

/** The result in a few words, for tools that return a list. */
const found = (out: Record<string, unknown>) => (typeof out.count === "number" ? (out.count === 0 ? "Found nothing." : `Found ${out.count}.`) : undefined);

/** What a step means, in words. The payloads below it have the details. */
function describe(step: StepView): View {
  const out = step.outputPayload;
  const text = (key: string) => (typeof out[key] === "string" ? out[key] : undefined);
  if (step.modelId && step.status === "ERROR") return { icon: TriangleAlert, tone: "bg-danger text-white", title: `${step.agentRole.charAt(0)}${step.agentRole.slice(1).toLowerCase()} got no answer from the model`, text: text("reason") };
  if (step.agentRole === "PLANNER") return { icon: ClipboardList, tone: "bg-model text-white", title: "Planner wrote a plan", text: Array.isArray(out.plan) ? out.plan.map((line, i) => `${i + 1}. ${String(line)}`).join("\n") : undefined };
  if (step.agentRole === "VERIFIER") return { icon: ShieldCheck, tone: "bg-model text-white", title: out.verdict === "PASS" ? "Verifier passed the answer" : "Verifier sent the answer back", text: text("reason") };
  if (step.agentRole === "EXECUTOR") {
    const call = out.toolCall as { name?: string } | undefined;
    return call?.name ? { icon: Bot, tone: "bg-model text-white", title: `Executor asked for ${call.name}`, text: text("thought") } : { icon: Bot, tone: "bg-model text-white", title: "Executor answered", text: text("text") };
  }
  if (step.agentRole === "MCP_TOOL") {
    if (out.error === "LOOP_DETECTED") return { icon: X, tone: "bg-danger text-white", title: `${step.toolName} was not run again`, text: text("reason") };
    return step.status === "ERROR" ? { icon: TriangleAlert, tone: "bg-danger text-white", title: `${step.toolName} refused`, text: text("error") } : { icon: Wrench, tone: "bg-tool text-white", title: `${step.toolName} ran`, text: found(out) };
  }
  if (step.status === "SUSPENDED") return { icon: Hand, tone: "bg-hold text-ink", title: `Held before ${step.toolName}`, text: "High-risk tools wait for a person." };
  const waited = `after ${formatMs(step.durationMs)}`;
  // An evaluation has nobody to ask, so its suite decides. That is not a person, and the trace says so.
  if (out.by === "EVALUATION") return out.decision === "REJECT" ? { icon: X, tone: "bg-danger text-white", title: "Refused by the test", text: text("feedback") } : { icon: Check, tone: "bg-ok text-white", title: "Approved by the test" };
  if (out.decision === "REJECT") return { icon: X, tone: "bg-danger text-white", title: `A person rejected it ${waited}`, text: text("feedback") };
  if (out.decision === "EDIT_ARGS") return { icon: Pencil, tone: "bg-ok text-white", title: `A person changed the call and approved it ${waited}` };
  return { icon: Check, tone: "bg-ok text-white", title: `A person approved it ${waited}` };
}

type Props = {
  run: RunView; /** What the run is doing at this moment, as the last line of the list. */ now: string | null; off: string | null;
  open: number | null; onOpen: (step: number | null) => void; onGoTo: (step: number) => void;
};

/** Every step in order. One of them can be open, with all that is known about it and the place to branch off. */
export const StepList = ({ run, now, off, open, onOpen, onGoTo }: Props) => (
  <ol className="border-t">
    {run.trace.map((step) => {
      const { icon: Icon, tone, title, text } = describe(step);
      const index = step.stepIndex;
      const isOpen = open === index;
      // What a model read is the whole conversation, which is the checkpoint. Only its own words are shown.
      const input = step.modelId ? {} : step.inputPayload;
      const edited = run.forkedFromStep === index && run.forkEdits.includes("output");
      return (
        <li key={index} id={`step-${index + 1}`} className={cn("scroll-mt-4 border-b", step.parentStep !== null && "sm:pl-12", isOpen && "bg-ground/60")}>
          <button type="button" aria-expanded={isOpen} onClick={() => onOpen(isOpen ? null : index)} className="flex w-full gap-4 py-4 pr-2 text-left hover:bg-ground">
            <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-sm", tone)}><Icon className="size-4.5" aria-hidden /></span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-baseline justify-between gap-x-6">
                <span className="font-bold break-words"><span className="num font-normal text-muted">{index + 1}. </span>{title}{edited && <span className="font-normal text-muted">, changed for this branch</span>}</span>
                {step.agentRole !== "HUMAN_APPROVAL" && step.durationMs > 0 && <span className="num text-sm text-muted">{formatMs(step.durationMs)}{step.modelId && <>, {formatCount(step.tokensIn)} tokens in, {formatCount(step.tokensOut)} out, {formatUsd(step.costUsd)}</>}</span>}
              </span>
              {text && <span className="mt-1 block max-w-3xl whitespace-pre-wrap">{text}</span>}
            </span>
            <ChevronDown className={cn("mt-1.5 size-5 shrink-0 text-muted transition-transform", isOpen && "rotate-180")} aria-hidden />
          </button>
          {isOpen && (
            <div className="space-y-7 px-3 pb-6 sm:pr-2 sm:pl-12">
              <section><h4 className="mb-2 font-bold">Payloads</h4>
                <div className="grid gap-4 lg:grid-cols-2"><Payload label="In" value={input} /><Payload label="Out" value={step.outputPayload} /></div>
                {step.modelId && <p className="mt-2 text-sm text-muted">Answered by {modelLabel(step.modelId)}.</p>}
              </section>
              <section><h4 className="mb-2 font-bold">Another way from here</h4><ForkPanel run={run} step={index} off={off} onGoTo={onGoTo} /></section>
              <section><h4 className="mb-2 font-bold">Checkpoint after this step</h4><Checkpoint runId={run.id} step={index} before={run.trace[index - 1]?.checkpoint ?? 1} /></section>
            </div>
          )}
        </li>
      );
    })}
    {now && (
      <li className="flex items-center gap-4 border-b py-4">
        <span className="grid size-8 shrink-0 place-items-center rounded-sm bg-ground"><LoaderCircle className="size-4.5 animate-spin text-muted" aria-hidden /></span>
        <p className="font-bold">{now}</p>
      </li>
    )}
  </ol>
);
