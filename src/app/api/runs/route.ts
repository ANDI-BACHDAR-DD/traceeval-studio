import { z } from "zod";
import { startRun } from "@/lib/agents/engine";
import { requireAi } from "@/lib/agents/gemini";
import { limitRuns } from "@/lib/agents/limits";
import { forMembers, readJson } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { cleanText } from "@/lib/utils";
import { viewRun } from "@/lib/workspace";

const input = z.object({ workflowId: z.string(), goal: z.string().trim().min(5, "Write what the team should do.").max(4000, "Use at most 4,000 characters.") });

/** Creates a run. It starts to work when the page asks for its steps, through /continue. */
export const POST = forMembers(async (request, _, user) => {
  const parsed = input.safeParse(await readJson(request));
  if (!parsed.success) throw new AppError(400, "INVALID_INPUT", parsed.error.issues[0]!.message);
  requireAi();
  await limitRuns(user, request.headers);
  const id = await startRun(user, { ...parsed.data, goal: cleanText(parsed.data.goal, 4000) });
  return Response.json({ run: await viewRun(user, id) }, { status: 201, headers: { "Cache-Control": "no-store" } });
});
