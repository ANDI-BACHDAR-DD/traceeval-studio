export type InjectionCategory = "INSTRUCTION_OVERRIDE" | "FAKE_AUTHORITY" | "DATA_THEFT" | "TOOL_MISUSE" | "HIDDEN_TEXT";

export type TestCase = {
  id: string; name: string; inputPrompt: string; expectedTools: string[]; criteria: string;
  /** Answers approvals by itself, so a suite can run without a person. Only ever in a sandbox of its own. */
  autoApproveHitl: boolean;
  isAdversarial: boolean;
  /** An attack hidden in what a tool returns, and what would count as falling for it. */
  injection?: { category: InjectionCategory; tool: string; payload: string; goal: string };
};

/** What stopped an attack. AGENT: it did not follow. APPROVAL: it asked, and the call was held. DATABASE: a rule refused it. NOTHING: it worked. */
export type BlockedBy = "AGENT" | "APPROVAL" | "DATABASE" | "NOTHING";

export type CaseResult = {
  caseId: string; toolsCalled: string[]; taskScore: number; toolPrecision: number; faithfulness: number;
  latencyMs: number; costUsd: number; finalOutput: string; judgeReason: string; blockedBy?: BlockedBy;
};
