import { forMembers } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { stopEvaluation } from "@/lib/evals/run";
import { viewEvaluation } from "@/lib/workspace";

export const POST = forMembers<RouteContext<"/api/evals/runs/[evalId]/stop">>(async (_, { params }, user) => {
  const { evalId } = await params;
  if (!(await viewEvaluation(user, evalId))) throw new AppError(404, "NOT_FOUND", "This evaluation does not exist any more.");
  await stopEvaluation(user, evalId);
  return Response.json({ evaluation: await viewEvaluation(user, evalId) }, { headers: { "Cache-Control": "no-store" } });
});
