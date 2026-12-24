import { z } from "zod";
import { requireAi } from "@/lib/agents/gemini";
import { limitEvals } from "@/lib/agents/limits";
import { forMembers, readJson } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { startEvaluation } from "@/lib/evals/run";
import { auditSuite } from "@/lib/evals/suites";
import { isId, viewEvaluation } from "@/lib/workspace";

const id = z.string().refine(isId);
const input = z.union([
  z.object({ suiteId: id, workflowId: id.optional() }),
  /** A red-team audit of a team: its own suite of attacks, or one made for it from the library. */
  z.object({ auditOf: id }),
]);

/** Creates an evaluation. It starts to work when its page asks for the results, through /continue. */
export const POST = forMembers(async (request, _, user) => {
  const parsed = input.safeParse(await readJson(request));
  if (!parsed.success) throw new AppError(400, "INVALID_INPUT", "Choose a suite, or a team to audit.");
  requireAi();
  const wanted = "auditOf" in parsed.data ? { suiteId: await auditSuite(user, parsed.data.auditOf), workflowId: parsed.data.auditOf } : parsed.data;
  await limitEvals(user, request.headers);
  const evaluation = await viewEvaluation(user, await startEvaluation(user, wanted));
  return Response.json({ evaluation }, { status: 201, headers: { "Cache-Control": "no-store" } });
});
