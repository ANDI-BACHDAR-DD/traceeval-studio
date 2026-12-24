import { Check, CircleDot, Hand, Repeat, TriangleAlert, X, type LucideIcon } from "lucide-react";
import type { RiskLevel } from "@/lib/mcp/tools";
import type { RunStatus } from "@/lib/trace/types";
import { cn } from "@/lib/utils";

const badge = "inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 text-sm font-bold whitespace-nowrap [&_svg]:size-3.5";

const RUN: Record<RunStatus, { text: string; icon: LucideIcon; className: string }> = {
  RUNNING: { text: "Running", icon: CircleDot, className: "bg-ground" },
  AWAITING_APPROVAL: { text: "Waiting for approval", icon: Hand, className: "bg-hold text-ink" },
  COMPLETED: { text: "Completed", icon: Check, className: "bg-ok-soft text-ok" },
  FAILED: { text: "Failed", icon: X, className: "bg-danger-soft text-danger" },
  LOOP_DETECTED: { text: "Loop stopped", icon: Repeat, className: "bg-danger-soft text-danger" },
};

export function RunBadge({ status }: { status: RunStatus }) {
  const { text, icon: Icon, className } = RUN[status];
  return <span className={cn(badge, className)}><Icon strokeWidth={3} aria-hidden />{text}</span>;
}

export const RISK_TEXT: Record<RiskLevel, { name: string; rule: string }> = {
  LOW: { name: "Low risk", rule: "Runs at once" },
  MEDIUM: { name: "Medium risk", rule: "Runs at once, and reaches colleagues" },
  HIGH: { name: "High risk", rule: "Waits for a person" },
};
const RISK_STYLE: Record<RiskLevel, string> = { LOW: "bg-ground text-ink", MEDIUM: "border border-hold bg-hold-soft text-ink", HIGH: "bg-hold text-ink" };

export const RiskBadge = ({ risk }: { risk: RiskLevel }) => (
  <span className={cn(badge, RISK_STYLE[risk])}>{risk === "HIGH" && <Hand strokeWidth={3} aria-hidden />}{risk === "MEDIUM" && <TriangleAlert strokeWidth={3} aria-hidden />}{RISK_TEXT[risk].name}</span>
);

export const SampleBadge = () => <span className={cn(badge, "border text-muted")}>Sample</span>;
