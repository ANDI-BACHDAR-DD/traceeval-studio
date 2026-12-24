import { limitReads } from "@/lib/agents/limits";
import { problem } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { describeRun, pickUp, respond } from "@/lib/invoke";
import { authenticate } from "@/lib/keys";

export const maxDuration = 300;

/** Where a run stands. Asked every few seconds, this is also what carries on with a run that took longer than its first request. */
export async function GET(request: Request, { params }: RouteContext<"/api/v1/runs/[runId]">) {
  try {
    const { actor, keyId } = await authenticate(request);
    await limitReads(keyId);
    const result = await describeRun(actor, (await params).runId);
    if (!result) throw new AppError(404, "NOT_FOUND", "There is no such run in this workspace.");
    if (result.status === "RUNNING") await pickUp(actor, result.trace_id);
    return respond(result);
  } catch (error) {
    return problem(request, error);
  }
}
