"use client";

import { useState } from "react";
import { layoutFlame, type FlameBar, type FlameMetric } from "@/lib/trace/flame";
import type { StepView } from "@/lib/trace/view";
import { cn, formatCount, formatMs, formatUsd, plural } from "@/lib/utils";
import { HoldingLine } from "./holding-line";

const METRICS: { id: FlameMetric; name: string; format: (n: number) => string; about: string }[] = [
  { id: "TIME", name: "Time", format: formatMs, about: "of work" },
  { id: "TOKENS", name: "Tokens", format: (n) => plural(n, "token"), about: "read and written by models" },
  { id: "COST", name: "Cost", format: formatUsd, about: "for model turns" },
];
const FILL = { GROUP: "bg-ground text-ink hover:bg-line", MODEL: "bg-model text-white", TOOL: "bg-tool text-white", ERROR: "bg-danger text-white" };
const pct = (share: number) => `${(share * 100).toFixed(3)}%`;

/**
 * Where the time, the tokens or the money of a run went. The run on top, below it the agent at work, below that every step.
 * Pointing at a bar, or reaching it with the keyboard, spells it out in the line underneath; a click opens the step.
 */
export function Flamegraph({ steps, selected, onSelect }: { steps: StepView[]; selected: number | null; onSelect: (step: number) => void }) {
  const [metricId, setMetric] = useState<FlameMetric>("TIME");
  const [pointed, setPointed] = useState<string | null>(null);
  const metric = METRICS.find((m) => m.id === metricId)!;
  const { bars, holds, total } = layoutFlame(steps, metricId);

  const step = (index: number) => steps.find((s) => s.stepIndex === index)!;
  const describe = (bar: FlameBar): string => {
    const share = total > 0 ? `, ${Math.round((bar.value / total) * 100)}% of the run` : "";
    if (bar.row < 2) return `${bar.label}: ${metric.format(bar.value)}${bar.row === 1 ? share : ""}`;
    const s = step(bar.step);
    const numbers = [formatMs(s.durationMs), ...(s.modelId ? [`${formatCount(s.tokensIn)} tokens in, ${formatCount(s.tokensOut)} out`, formatUsd(s.costUsd)] : [])].join(", ");
    return `Step ${s.stepIndex + 1}, ${s.toolName ?? s.agentRole.charAt(0) + s.agentRole.slice(1).toLowerCase()}: ${numbers}${share}`;
  };
  const wait = (h: (typeof holds)[number]) => `Step ${h.step + 1}, ${step(h.step).toolName}: ${h.state === "WAITING" ? "waiting for a person" : `${h.state === "REJECTED" ? "rejected" : "approved"} by a person after ${formatMs(h.waitedMs)}`}`;
  const focus = bars.find((b) => b.key === pointed) ?? bars.find((b) => b.key === `step-${selected}`);
  const held = holds.find((h) => `hold-${h.step}` === pointed) ?? (focus ? undefined : holds.find((h) => h.step === selected));
  const point = (key: string) => ({ onMouseEnter: () => setPointed(key), onMouseLeave: () => setPointed(null), onFocus: () => setPointed(key), onBlur: () => setPointed(null) });

  return (
    <figure>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div role="group" aria-label="What the width of a bar means" className="flex">
          {METRICS.map((m) => <button key={m.id} type="button" aria-pressed={m.id === metricId} onClick={() => setMetric(m.id)} className="h-9 border-y border-r px-4 first:rounded-l first:border-l last:rounded-r hover:bg-ground aria-pressed:bg-ink aria-pressed:text-white">{m.name}</button>)}
        </div>
        <p className="num text-muted">{metric.format(total)} {metric.about}</p>
      </div>
      <div className="relative space-y-1 text-sm" onMouseLeave={() => setPointed(null)}>
        {([0, 1, 2] as const).map((row) => (
          <div key={row} className="relative h-9">
            {bars.filter((b) => b.row === row).map((bar) => (
              <button
                key={bar.key} type="button" aria-label={describe(bar)} aria-pressed={bar.row === 2 ? bar.step === selected : undefined} onClick={() => onSelect(bar.step)} {...point(bar.key)}
                className={cn("@container absolute inset-y-0 overflow-hidden rounded-xs text-left whitespace-nowrap transition-[left,width] duration-300 hover:z-10 hover:brightness-90 focus-visible:z-10", FILL[bar.kind], bar.row === 2 && bar.step === selected && "z-10 outline-3 outline-ink")}
                style={{ left: `min(${pct(bar.left)}, calc(100% - 4px))`, width: `max(4px, calc(${pct(bar.width)} - 2px))` }}
              >
                {/* What was read is darker: a long conversation costs more with every turn. */}
                {bar.read !== undefined && <span aria-hidden className="absolute inset-y-0 left-0 bg-black/25" style={{ width: pct(bar.read) }} />}
                {/* Only where the whole word fits. */}
                <span className={cn("relative hidden px-2", bar.row === 2 ? "@[3.9rem]:block" : "@[4.6rem]:block", bar.kind === "TOOL" && "@[3.9rem]:hidden @[9rem]:block")}>{bar.label}</span>
              </button>
            ))}
          </div>
        ))}
        {holds.map((h) => (
          <button key={h.step} type="button" aria-label={wait(h)} aria-pressed={h.step === selected} onClick={() => onSelect(h.step)} {...point(`hold-${h.step}`)} className={cn("absolute top-10 bottom-0 z-10 !mt-0 min-w-2.5 rounded-xs hover:brightness-125", h.step === selected && "outline-3 outline-ink")} style={{ left: `min(${pct(h.left)}, calc(100% - 10px))`, width: `calc(${pct(h.width)} - 2px)` }}>
            <HoldingLine state={h.state} className="inset-x-0" />
          </button>
        ))}
      </div>
      <figcaption className="mt-3 min-h-12 text-sm sm:min-h-6" aria-live="off">
        {held ? wait(held) : focus ? describe(focus) : <span className="text-muted">Point at a bar to read it, or click it to open the step.{metricId === "TIME" && holds.some((h) => h.waitedMs) && " Waiting for a person is not to scale."}{metricId === "TOKENS" && " The darker part was read, the rest was written."}</span>}
      </figcaption>
    </figure>
  );
}
