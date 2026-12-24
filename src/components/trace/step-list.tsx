import { Bot, Check, ClipboardList, Hand, LoaderCircle, Pencil, ShieldCheck, TriangleAlert, Wrench, X, type LucideIcon } from "lucide-react";
import type { StepView } from "@/lib/trace/view";
import { cn, formatCount, formatMs, formatUsd } from "@/lib/utils";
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
  if (out.decision === "REJECT") return { icon: X, tone: "bg-danger text-white", title: `A person rejected it ${waited}`, text: text("feedback") };
  if (out.decision === "EDIT_ARGS") return { icon: Pencil, tone: "bg-ok text-white", title: `A person changed the call and approved it ${waited}` };
  return { icon: Check, tone: "bg-ok text-white", title: `A person approved it ${waited}` };
}

/** `now` is what the run is doing at this moment, as the last line of the list. */
export const StepList = ({ steps, now }: { steps: StepView[]; now?: string | null }) => (
  <ol className="border-t">
    {steps.map((step) => {
      const { icon: Icon, tone, title, text } = describe(step);
      const human = step.agentRole === "HUMAN_APPROVAL";
      // What a model read is the whole conversation, which is the step before this one. Only its own words are shown.
      const [input, output] = step.modelId ? [{}, step.outputPayload] : [step.inputPayload, step.outputPayload];
      return (
        <li key={step.stepIndex} id={`step-${step.stepIndex + 1}`} className={cn("scroll-mt-4 border-b py-4 target:bg-hold-soft", step.parentStep !== null && "sm:pl-12")}>
          <div className="flex gap-4">
            <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-sm", tone)}><Icon className="size-4.5" aria-hidden /></span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-6">
                <h3 className="font-bold break-words"><span className="num font-normal text-muted">{step.stepIndex + 1}. </span>{title}</h3>
                {!human && step.durationMs > 0 && <p className="num text-sm text-muted">{formatMs(step.durationMs)}{step.modelId && <>, {formatCount(step.tokensIn)} tokens in, {formatCount(step.tokensOut)} out, {formatUsd(step.costUsd)}</>}</p>}
              </div>
              {text && <p className="mt-1 max-w-3xl whitespace-pre-wrap">{text}</p>}
              <details className="mt-2"><summary className="text-sm text-muted underline underline-offset-4">Payloads and checkpoint</summary>
                <div className="mt-3 grid gap-4 lg:grid-cols-2">
                  <Payload label="In" value={input} /><Payload label="Out" value={output} />
                </div>
                <p className="mt-3 text-sm text-muted">Checkpoint: the conversation up to here, {step.checkpoint} {step.checkpoint === 1 ? "message" : "messages"}, is stored with this step.</p>
              </details>
            </div>
          </div>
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
