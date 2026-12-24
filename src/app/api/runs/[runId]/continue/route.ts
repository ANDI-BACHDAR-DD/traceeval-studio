import { requireAi } from "@/lib/agents/gemini";
import { limitTurns } from "@/lib/agents/limits";
import { forMembers, streamRun } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { viewRun } from "@/lib/workspace";

export const maxDuration = 300;

/** Works on a run from wherever it stands and streams its steps. While somebody else is working on it, the stream ends at once. */
export const POST = forMembers<RouteContext<"/api/runs/[runId]/continue">>(async (request, { params }, user) => {
  requireAi();
  const { runId } = await params;
  await limitTurns(user, request.headers);
  if (!(await viewRun(user, runId))) throw new AppError(404, "NOT_FOUND", "This run does not exist any more.");
  return streamRun(user, runId);
});
