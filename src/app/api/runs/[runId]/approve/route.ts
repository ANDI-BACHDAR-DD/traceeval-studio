import { z } from "zod";
import { answerCall } from "@/lib/agents/engine";
import { requireAi } from "@/lib/agents/gemini";
import { limitTurns } from "@/lib/agents/limits";
import { forMembers, readJson, streamRun } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { cleanJson } from "@/lib/utils";

export const maxDuration = 300;

const callId = z.string().max(60);
const answer = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("APPROVE"), callId }),
  z.object({ decision: z.literal("EDIT_ARGS"), callId, args: z.record(z.string(), z.unknown()) }),
  z.object({ decision: z.literal("REJECT"), callId, feedback: z.string().trim().min(3, "Say why, so the agent can do better.").max(1000, "Use at most 1,000 characters.") }),
], "Answer with APPROVE, EDIT_ARGS or REJECT.");

/** A person's answer to a held call. The run goes on right away, and the response streams its next steps. */
export const POST = forMembers<RouteContext<"/api/runs/[runId]/approve">>(async (request, { params }, user) => {
  const parsed = answer.safeParse(await readJson(request));
  if (!parsed.success) throw new AppError(400, "INVALID_INPUT", parsed.error.issues[0]!.message);
  // Before the answer is recorded: an approved call that nobody can carry on with would be stuck.
  requireAi();
  await limitTurns(user, request.headers);
  return streamRun(user, await answerCall(user, (await params).runId, cleanJson(parsed.data)));
});
