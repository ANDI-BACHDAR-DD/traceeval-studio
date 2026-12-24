import { layoutTrace, LANES, type Lane, type TraceStep } from "@/lib/trace/layout";
import { cn, formatMs, plural } from "@/lib/utils";
import { HoldingLine } from "./holding-line";

const LANE_NAME: Record<Lane, string> = { PLANNER: "Planner", EXECUTOR: "Executor", TOOLS: "Tools", VERIFIER: "Verifier" };
const FILL = { MODEL: "bg-model", TOOL: "bg-tool", ERROR: "bg-danger" };
const pct = (share: number) => `${(share * 100).toFixed(3)}%`;

export function describeTrace(steps: TraceStep[]): string {
  const { workMs, holds } = layoutTrace(steps);
  const tools = steps.filter((s) => s.agentRole === "MCP_TOOL").length;
  const waiting = holds.some((h) => h.state === "WAITING");
  return `${plural(steps.filter((s) => s.agentRole !== "MCP_TOOL" && s.agentRole !== "HUMAN_APPROVAL").length, "model turn")} and ${plural(tools, "tool call")} in ${formatMs(workMs)}${holds.length ? `, held ${plural(holds.length, "time")} for a person` : ""}${waiting ? ", still waiting" : ""}.`;
}

/**
 * A run on one line of time, a lane for each agent. `mini` is for lists. With `linkSteps`, every bar leads to its step
 * further down the page. `animateFrom` lets bars from that step on grow in, one after the other.
 */
export function TraceStrip({ steps, mini, linkSteps, animateFrom }: { steps: TraceStep[]; mini?: boolean; linkSteps?: boolean; animateFrom?: number }) {
  const { bars, holds, workMs } = layoutTrace(steps);
  const lanes = LANES.filter((lane) => lane === "EXECUTOR" || lane === "TOOLS" || bars.some((b) => b.lane === lane));
  const label = (step: number) => { const s = steps.find((x) => x.stepIndex === step)!; return `Step ${step + 1}: ${s.toolName ?? LANE_NAME[s.agentRole as Lane]}, ${formatMs(s.durationMs)}`; };
  const shape = (step: number, className: string, style: React.CSSProperties) =>
    linkSteps ? <a key={step} href={`#step-${step + 1}`} title={label(step)} aria-label={label(step)} className={cn(className, "hover:brightness-90")} style={style} /> : <span key={step} className={className} style={style} />;
  return (
    <figure className={cn("w-full", !mini && "text-sm")} {...(linkSteps ? {} : { role: "img", "aria-label": describeTrace(steps) })}>
      <div className="relative">
        {lanes.map((lane) => (
          <div key={lane} className={cn("flex items-center", !mini && "border-t last:border-b")}>
            {!mini && <span className="w-20 shrink-0 text-muted sm:w-24">{LANE_NAME[lane]}</span>}
            <div className={cn("relative flex-1", mini ? "my-px h-1.5 bg-ground" : "h-11")}>
              {bars.filter((b) => b.lane === lane).map((b) => shape(b.step, cn("absolute rounded-xs", mini ? "inset-y-0" : "inset-y-2", FILL[b.kind], animateFrom !== undefined && b.step >= animateFrom && "run-in"), {
                left: `min(${pct(b.left)}, calc(100% - ${mini ? 2 : 4}px))`, width: `max(${mini ? 2 : 4}px, calc(${pct(b.width)} - ${mini ? 0 : 2}px))`, ...(animateFrom !== undefined && b.step >= animateFrom && { animationDelay: `${(b.step - animateFrom) * 160}ms` }),
              }))}
            </div>
          </div>
        ))}
        <div className={cn("pointer-events-none absolute inset-y-0 right-0", mini ? "left-0" : "left-20 sm:left-24")}>
          {holds.map((h) => (
            <span key={h.step} className="absolute inset-y-0" style={{ left: pct(h.left), width: `max(${mini ? 7 : 11}px, ${pct(h.width)})` }}><HoldingLine state={h.state} className="inset-x-0" /></span>
          ))}
        </div>
      </div>
      {!mini && <figcaption className="mt-2 flex justify-between pl-20 text-muted sm:pl-24"><span>0 s</span><span>{formatMs(workMs)} of work{holds.some((h) => h.waitedMs) && ", waiting not to scale"}</span></figcaption>}
    </figure>
  );
}

const KEY = [["bg-model", "A model thinks"], ["bg-tool", "A tool runs"], ["bg-danger", "Stopped"]] as const;
export const TraceKey = () => (
  <ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted">
    {KEY.map(([color, text]) => <li key={text} className="flex items-center gap-2"><span className={cn("h-3 w-5 rounded-xs", color)} />{text}</li>)}
    <li className="flex items-center gap-2"><span className="relative h-4 w-5"><HoldingLine state="WAITING" className="inset-x-0" /></span>Held for a person</li>
  </ul>
);
