import "server-only";
import { createGoogle } from "@ai-sdk/google";
import { env } from "../env";
import { AppError } from "../errors";
import type { ModelSource } from "./ask";

export const aiReady = () => Boolean(env().GEMINI_API_KEY);
export const AI_OFF = "Running agents is not switched on for this site yet.";
export function requireAi() {
  if (!aiReady()) throw new AppError(503, "AI_DISABLED", AI_OFF);
}

/** The key is read when a model is asked, so everything else works on a deployment without one. */
export const gemini: ModelSource = (modelId) => {
  requireAi();
  return createGoogle({ apiKey: env().GEMINI_API_KEY! })(modelId);
};
