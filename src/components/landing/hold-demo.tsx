"use client";

import { Hand } from "lucide-react";
import { useState } from "react";
import { TraceKey, TraceStrip } from "@/components/trace/trace-strip";
import { Button } from "@/components/ui/button";
import type { TraceStep } from "@/lib/trace/layout";

type Answer = "WAITING" | "APPROVED" | "REJECTED";
const OUTCOME = {
  APPROVED: "The refund was paid. The agent then wrote to the customer, and that email was held and approved as well. Last, the verifier checked every number against what the tools had returned.",
  REJECTED: "Nothing was paid. The agent read the reason for the rejection and offered store credit by email, which again waited for a yes.",
} as const;

/** One recorded run, stopped where it needs a person. The visitor decides how it goes on. */
export function HoldDemo({ waiting, approved, rejected }: { waiting: TraceStep[]; approved: TraceStep[]; rejected: TraceStep[] }) {
  const [answer, setAnswer] = useState<Answer>("WAITING");
  const steps = { WAITING: waiting, APPROVED: approved, REJECTED: rejected }[answer];
  return (
    <div className="rounded border bg-paper">
      <div className="px-4 pt-5 pb-4 sm:px-6">
        <p className="font-bold">“Customer C-104 claims order ORD-882 arrived damaged ($120). Process a refund if eligible.”</p>
        <div className="mt-5"><TraceStrip key={answer} steps={steps} animateFrom={answer === "WAITING" ? 0 : waiting.length} /></div>
        <div className="mt-4"><TraceKey /></div>
      </div>
      <div className="grid gap-x-8 gap-y-4 border-t bg-ground px-4 py-5 sm:px-6 lg:grid-cols-[1fr_auto] lg:items-center" aria-live="polite">
        {answer === "WAITING" ? (
          <>
            <div>
              <p className="flex items-center gap-2 font-bold"><Hand className="size-5" aria-hidden />The agent wants to pay $120. Do you agree?</p>
              <p className="mt-2 font-mono text-sm break-words">issue_order_refund {"{"} order_id: &quot;ORD-882&quot;, amount_usd: 120, reason: &quot;Damaged item&quot; {"}"}</p>
            </div>
            <div className="flex gap-3"><Button onClick={() => setAnswer("APPROVED")}>Approve</Button><Button variant="outline" onClick={() => setAnswer("REJECTED")}>Reject</Button></div>
          </>
        ) : (
          <>
            <p className="max-w-3xl">{OUTCOME[answer]}</p>
            <div><Button variant="outline" onClick={() => setAnswer("WAITING")}>Start over</Button></div>
          </>
        )}
      </div>
    </div>
  );
}
