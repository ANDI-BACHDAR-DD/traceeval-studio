import { z } from "zod";
import { requireAi } from "@/lib/agents/gemini";
import { limitInvoke } from "@/lib/agents/limits";
import { problem, readJson } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { describeRun, invoke, respond, work } from "@/lib/invoke";
import { authenticate } from "@/lib/keys";
import { cleanText } from "@/lib/utils";

export const maxDuration = 300;
/** Most proxies and clients give up after a minute or two. Longer runs are answered with 202 and an address to ask. */
const WAIT_MS = 90_000;

const body = z.object({
  input: z.string("Send the task as input.").trim().min(5, "The input needs at least 5 characters.").max(4000, "The input has room for 4,000 characters."),
  version: z.string().regex(/^v\d+\.\d+$/, 'A version looks like "v2.0".').optional(),
}, "Send a JSON object with an input.");

/** Runs an agent for a program. High-risk calls still wait for a person: a key is not an approval. */
export async function POST(request: Request, { params }: RouteContext<"/api/v1/invoke/[agentSlug]">) {
  try {
    const caller = await authenticate(request);
    const parsed = body.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError(400, "INVALID_INPUT", parsed.error.issues[0]!.message);
    const idempotencyKey = request.headers.get("idempotency-key")?.trim() || undefined;
    if (idempotencyKey && !/^[\x21-\x7e]{1,200}$/.test(idempotencyKey)) throw new AppError(400, "INVALID_INPUT", "An Idempotency-Key has 1 to 200 visible ASCII characters.");
    requireAi();
    const { id } = await invoke(caller, { slug: (await params).agentSlug, input: cleanText(parsed.data.input, 4000), version: parsed.data.version, idempotencyKey }, () => limitInvoke({ id: caller.keyId, isDemo: caller.isDemo }, request.headers));
    await work(caller.actor, id, WAIT_MS);
    return respond((await describeRun(caller.actor, id))!);
  } catch (error) {
    return problem(request, error);
  }
}
