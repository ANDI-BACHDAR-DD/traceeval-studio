import { forMembers } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { viewEvaluation } from "@/lib/workspace";

export const GET = forMembers<RouteContext<"/api/evals/runs/[evalId]">>(async (_, { params }, user) => {
  const evaluation = await viewEvaluation(user, (await params).evalId);
  if (!evaluation) throw new AppError(404, "NOT_FOUND", "This evaluation does not exist any more.");
  return Response.json({ evaluation }, { headers: { "Cache-Control": "no-store" } });
});
