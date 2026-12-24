import { requireAi } from "@/lib/agents/gemini";
import { limitTurns } from "@/lib/agents/limits";
import { forMembers, streamEvaluation } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { resumeEvaluation } from "@/lib/evals/run";
import { viewEvaluation } from "@/lib/workspace";

export const maxDuration = 300;

/** Works on an evaluation from the case it stands at and streams the results. One that was stopped goes on. */
export const POST = forMembers<RouteContext<"/api/evals/runs/[evalId]/continue">>(async (request, { params }, user) => {
  requireAi();
  const { evalId } = await params;
  await limitTurns(user, request.headers);
  const evaluation = await viewEvaluation(user, evalId);
  if (!evaluation) throw new AppError(404, "NOT_FOUND", "This evaluation does not exist any more.");
  if (evaluation.status === "STOPPED") await resumeEvaluation(user, evalId);
  return streamEvaluation(user, evalId);
});
