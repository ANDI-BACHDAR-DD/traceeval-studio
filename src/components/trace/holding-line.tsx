import { cn } from "@/lib/utils";

/**
 * The marking pilots stop at before a runway: solid lines on the side that waits, dashed ones on the side that is clear.
 * Here it stands for a person's decision.
 */
export function HoldingLine({ state, className }: { state: "WAITING" | "CLEARED" | "REJECTED"; className?: string }) {
  const color = state === "WAITING" ? "var(--color-hold)" : state === "REJECTED" ? "#e8627a" : "#8c98a4";
  const line = (left: string, dashed: boolean) => (
    <span aria-hidden className="absolute inset-y-0 w-[13%] max-w-1" style={{ left, background: dashed ? `repeating-linear-gradient(${color} 0 6px, transparent 6px 11px)` : color }} />
  );
  return <span className={cn("absolute inset-y-0 block overflow-hidden rounded-xs bg-ink", className)}>{line("12%", false)}{line("32%", false)}{line("55%", true)}{line("76%", true)}</span>;
}
