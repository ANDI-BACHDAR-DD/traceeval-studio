import "server-only";
import { after } from "next/server";
import { currentUser, type User } from "./auth";
import { drive, type EngineEvent } from "./agents/engine";
import { gemini } from "./agents/gemini";
import { AppError } from "./errors";
import { evaluate, type EvalEvent } from "./evals/run";
import { log } from "./log";
import { callOutside } from "./mcp/outside";
import type { RunView } from "./trace/view";
import { viewEvaluation, viewRun, type EvalView } from "./workspace";

type Handler<C> = (request: Request, context: C, user: User) => Promise<Response>;

/** For the API that the app's own pages call: signed in, from this site, and errors as JSON a person can read. */
export const forMembers = <C>(handler: Handler<C>) => async (request: Request, context: C): Promise<Response> => {
  try {
    // The session cookie is SameSite=Lax already. This also covers another app on a sibling domain.
    const from = request.headers.get("sec-fetch-site");
    if (request.method !== "GET" && from && from !== "same-origin") throw new AppError(403, "CROSS_SITE", "This request came from another site.");
    const user = await currentUser();
    if (!user) throw new AppError(401, "SIGNED_OUT", "Your session has ended. Log in again.");
    return await handler(request, context, user);
  } catch (error) {
    return problem(request, error);
  }
};

/** What went wrong as JSON. Only messages written for the caller get out. */
export function problem(request: Request, error: unknown): Response {
  if (!(error instanceof AppError)) log("error", "api.failed", { path: new URL(request.url).pathname, error });
  const shown = error instanceof AppError ? error : new AppError(500, "INTERNAL", "Something went wrong on our side. Try again.");
  return Response.json({ error: { code: shown.code, message: shown.message, ...(shown.extra.fields && { fields: shown.extra.fields }) } }, { status: shown.status, headers: { "Cache-Control": "no-store", ...shown.extra.headers } });
}

export async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > 100_000) throw new AppError(413, "TOO_LARGE", "This request is too large.");
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError(400, "INVALID_JSON", "The request is not valid JSON.");
  }
}

/** One JSON object per line. The first and the last line carry the whole run, the ones between only what is new. */
export type RunLine = EngineEvent | { type: "run"; run: RunView };
export type EvalLine = EvalEvent | { type: "evaluation"; evaluation: EvalView };

/**
 * Does some work and reports on it line by line. The work does not depend on the reader: closing the tab ends the stream,
 * and the work goes on.
 */
function streamLines<L>(work: (send: (line: L) => void) => Promise<void>, about: Record<string, string>): Response {
  const encoder = new TextEncoder();
  let reader: ReadableStreamDefaultController<Uint8Array> | null = null;
  const send = (line: L) => {
    try {
      reader?.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
    } catch {
      reader = null;
    }
  };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      reader = controller;
      const working = (async () => {
        try {
          await work(send);
        } catch (error) {
          log("error", "stream.failed", { ...about, error });
        }
        try { reader?.close(); } catch { /* the reader left */ }
      })();
      after(() => working);
    },
    cancel() { reader = null; },
  });
  return new Response(body, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
}

export const streamRun = (user: User, runId: string) =>
  streamLines<RunLine>(async (send) => {
    const sendRun = async () => { const run = await viewRun(user, runId); if (run) send({ type: "run", run }); };
    await sendRun();
    await drive(user, runId, { source: gemini, outside: callOutside(), onEvent: send });
    await sendRun();
  }, { runId });

export const streamEvaluation = (user: User, id: string) =>
  streamLines<EvalLine>(async (send) => {
    const sendAll = async () => { const evaluation = await viewEvaluation(user, id); if (evaluation) send({ type: "evaluation", evaluation }); };
    await evaluate(user, id, { source: gemini, outside: callOutside(), onEvent: send });
    await sendAll();
  }, { evaluation: id });
