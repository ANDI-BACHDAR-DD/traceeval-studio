export type OrchestrationMode = "PLANNER_EXECUTOR_VERIFIER" | "SINGLE_REACT";

/** Everything about a workflow that decides how a run goes. Stored with each run, because prompts change later. */
export type WorkflowConfig = {
  orchestrationMode: OrchestrationMode; plannerPrompt: string; executorPrompt: string; verifierPrompt: string;
  modelId: string; temperature: number; maxSteps: number; enabledTools: string[]; promptVersion: string;
};
