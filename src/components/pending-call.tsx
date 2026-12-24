import type { ReactNode } from "react";
import { inOrder } from "@/lib/mcp/tools";
import type { PendingToolCall } from "@/lib/trace/types";
import { HoldingLine } from "./trace/holding-line";
import { Payload } from "./trace/payload";

/** A call that has not happened yet. The holding line runs down its left side. */
export const PendingCall = ({ call, children }: { call: PendingToolCall; children?: ReactNode }) => (
  <div className="relative rounded border bg-paper pl-9">
    <HoldingLine state="WAITING" className="left-0 w-6 rounded-r-none" />
    <div className="grid gap-x-10 gap-y-4 p-5 lg:grid-cols-2">
      <div>
        <h2 className="text-xl font-bold">Held: {call.name}</h2>
        <p className="mt-1">This tool is high risk, so the run stopped before calling it. Nothing has happened in the shop.</p>
        {children && <div className="mt-4">{children}</div>}
      </div>
      <Payload label="What the agent wants to send" value={inOrder(call.name, call.args)} />
    </div>
  </div>
);
