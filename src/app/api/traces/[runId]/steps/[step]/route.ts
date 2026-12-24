import { forMembers } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { loadCheckpoint } from "@/lib/workspace";

/** The checkpoint of one step: everything that had been said up to there. Loaded on demand, because together they are large. */
export const GET = forMembers<RouteContext<"/api/traces/[runId]/steps/[step]">>(async (_, { params }, user) => {
  const { runId, step } = await params;
  const messages = /^\d{1,4}$/.test(step) ? await loadCheckpoint(user, runId, Number(step)) : null;
  if (!messages) throw new AppError(404, "NOT_FOUND", "This step does not exist any more.");
  return Response.json({ messages }, { headers: { "Cache-Control": "no-store" } });
});
