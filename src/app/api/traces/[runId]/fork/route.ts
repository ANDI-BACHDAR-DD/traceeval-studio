import { z } from "zod";
import { forkRun } from "@/lib/agents/fork";
import { requireAi } from "@/lib/agents/gemini";
import { limitRuns } from "@/lib/agents/limits";
import { MODELS } from "@/lib/agents/models";
import { forMembers, readJson } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { fieldErrors } from "@/lib/form";
import { cleanJson } from "@/lib/utils";

const prompt = z.string().trim().min(1, "The agent needs instructions.").max(12_000, "Use at most 12,000 characters.").optional();
const input = z.object({
  step: z.int().min(0).max(1000), executorPrompt: prompt, verifierPrompt: prompt,
  modelId: z.string().refine((id) => Object.hasOwn(MODELS, id), "Choose a model from the list.").optional(),
  maxSteps: z.int("Enter a whole number.").min(1, "Between 1 and 30.").max(30, "Between 1 and 30.").optional(),
  output: z.record(z.string(), z.unknown()).optional(),
});

/** Starts a branch after one step of a run. It goes to work when its page asks for the next steps, like any other run. */
export const POST = forMembers<RouteContext<"/api/traces/[runId]/fork">>(async (request, { params }, user) => {
  const parsed = input.safeParse(await readJson(request));
  if (!parsed.success) throw new AppError(400, "INVALID_INPUT", "Check the marked fields.", { fields: fieldErrors(parsed.error) });
  requireAi();
  await limitRuns(user, request.headers);
  return Response.json({ id: await forkRun(user, (await params).runId, cleanJson(parsed.data, 60_000)) }, { status: 201, headers: { "Cache-Control": "no-store" } });
});
