import { forMembers } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { viewRun } from "@/lib/workspace";

export const GET = forMembers<RouteContext<"/api/runs/[runId]">>(async (_, { params }, user) => {
  const run = await viewRun(user, (await params).runId);
  if (!run) throw new AppError(404, "NOT_FOUND", "This run does not exist any more.");
  return Response.json({ run }, { headers: { "Cache-Control": "no-store" } });
});
