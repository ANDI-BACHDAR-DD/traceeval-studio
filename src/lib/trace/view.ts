import type { traceSpans } from "../db/schema";
import { inOrder } from "../mcp/tools";
import type { OrchestrationMode } from "../agents/config";
import type { RiskLevel } from "../mcp/tools";
import type { TraceStep } from "./layout";
import type { Injection } from "../evals/types";
import type { AgentRole, ForkEdit, PendingToolCall, RunStatus, SpanStatus, SpanType, TriggerSource } from "./types";

type Json = Record<string, unknown>;
/** A step as the browser gets it: plain JSON, and the size of the checkpoint in place of the whole conversation. */
export type StepView = {
  stepIndex: number; parentStep: number | null; agentRole: AgentRole; spanType: SpanType; toolName: string | null; status: SpanStatus; modelId: string | null;
  durationMs: number; tokensIn: number; tokensOut: number; costUsd: number; inputPayload: Json; outputPayload: Json; checkpoint: number;
};
/** The part of a run that changes while it works. */
export type RunState = { status: RunStatus; steps: number; tokens: number; costUsd: number; durationMs: number; pending: PendingToolCall | null; finalOutput: string | null; stopReason: string | null };
export type RunView = RunState & {
  id: string; goal: string; workflowId: string; workflow: string; isSample: boolean; createdAt: string; promptVersion: string;
  /** Who started it, and the attack that was hidden in it, if it was a test of one. */
  trigger: TriggerSource; injection: Injection | null;
  /** Where this run branched off, if it did. */
  parentRunId: string | null; forkedFromStep: number | null; forkEdits: ForkEdit[];
  config: { mode: OrchestrationMode; executorPrompt: string; verifierPrompt: string; modelId: string; maxSteps: number };
  /** The tools this run may use. A tool that has been disconnected since has no risk level any more. */
  tools: { name: string; risk: RiskLevel | null }[];
  /** The run this one came from, its other branches, and the branches of this one. Empty for a run on its own. */
  family: Relative[];
  /** What the held tool accepts, for the form that changes its arguments. */
  pendingSchema: Json | null;
  /** Someone is working on it right now, maybe for another tab. */
  busy: boolean; trace: StepView[]; changes: { id: number; text: string; stepIndex: number | null }[];
};

export type Relative = { id: string; status: RunStatus; isSample: boolean; parentRunId: string | null; forkedFromStep: number | null; forkEdits: ForkEdit[]; outcome: string | null; steps: number; costUsd: number; durationMs: number; trace: TraceStep[] };

type Row = Omit<typeof traceSpans.$inferInsert, "messagesCheckpoint"> & { messagesCheckpoint?: unknown[]; checkpoint?: number };
export const toStep = (s: Row): StepView => ({
  stepIndex: s.stepIndex, parentStep: s.parentStep ?? null, agentRole: s.agentRole, spanType: s.spanType, toolName: s.toolName ?? null, status: s.status, modelId: s.modelId ?? null,
  durationMs: s.durationMs ?? 0, tokensIn: s.tokensIn ?? 0, tokensOut: s.tokensOut ?? 0, costUsd: s.costUsd ?? 0, inputPayload: s.spanType === "TOOL_CALL" ? inOrder(s.toolName ?? "", s.inputPayload ?? {}) : (s.inputPayload ?? {}), outputPayload: s.outputPayload ?? {},
  checkpoint: s.checkpoint ?? s.messagesCheckpoint?.length ?? 0,
});
