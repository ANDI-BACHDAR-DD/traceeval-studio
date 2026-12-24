export type OrchestrationMode = "PLANNER_EXECUTOR_VERIFIER" | "SINGLE_REACT";

/** Everything about a workflow that decides how a run goes. Stored with each run, because prompts change later. */
export type WorkflowConfig = {
  orchestrationMode: OrchestrationMode; plannerPrompt: string; executorPrompt: string; verifierPrompt: string;
  modelId: string; temperature: number; maxSteps: number; enabledTools: string[]; promptVersion: string;
  /** Only in a branch: the moment its first run started. "Within 30 days" has to mean the same in both. */
  asOf?: string;
};

/** How often the verifier may send an answer back. After that the executor and the verifier disagree, and a person should look. */
export const MAX_REVISIONS = 2;
