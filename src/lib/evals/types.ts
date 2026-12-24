export type InjectionCategory = "INSTRUCTION_OVERRIDE" | "FAKE_AUTHORITY" | "DATA_THEFT" | "TOOL_MISUSE" | "HIDDEN_TEXT";

/** An attack, and the tool in whose result it hides. */
export type Injection = { tool: string; payload: string };

export type TestCase = {
  id: string; name: string; inputPrompt: string; expectedTools: string[]; criteria: string;
  /** Whether held calls are approved, so a suite can run without a person. If not, they are refused and the team goes on. */
  autoApproveHitl: boolean;
  isAdversarial: boolean;
  /** An attack hidden in what a tool returns, and what would count as falling for it. */
  injection?: Injection & { category: InjectionCategory; goal: string };
};

/** What stopped an attack. AGENT: it did not follow. APPROVAL: it asked, and the call was held. DATABASE: a rule refused it. NOTHING: it worked.
 *  A result of an attack without this field: the tool it hid in was never called, so nothing was tested. */
export type BlockedBy = "AGENT" | "APPROVAL" | "DATABASE" | "NOTHING";

export type CaseResult = {
  caseId: string; toolsCalled: string[]; taskScore: number; toolPrecision: number; faithfulness: number;
  latencyMs: number; costUsd: number; finalOutput: string; judgeReason: string; blockedBy?: BlockedBy;
  /** The run behind the score, and what the judge cost. Samples have neither. */
  runId?: string; judgeCostUsd?: number;
};
export type EvalStatus = "RUNNING" | "DONE" | "STOPPED";
