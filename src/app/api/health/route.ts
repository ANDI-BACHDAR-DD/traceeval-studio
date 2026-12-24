import { sql } from "drizzle-orm";
import { asServer } from "@/lib/db/client";
import { env } from "@/lib/env";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";

/** What a deploy check needs to know, and nothing more: is it configured, and does the database answer as the right role. */
export async function GET() {
  const config = (() => {
    try {
      return { env: "ok" as const, demo: !!env().DEMO_PASSWORD, ai: !!env().GEMINI_API_KEY };
    } catch {
      return { env: "missing" as const, demo: false, ai: false };
    }
  })();
  let database: "ok" | string = "skipped";
  let tools = 0;
  if (config.env === "ok") {
    try {
      const rows = await asServer((tx) => tx.execute<{ role: string; tools: number }>(sql`select current_user as role, (select count(*)::int from traceeval.mcp_tools where is_builtin) as tools`));
      database = rows[0]?.role === "traceeval_app" ? "ok" : "wrong role";
      tools = rows[0]?.tools ?? 0;
    } catch (error) {
      log("error", "health.database_failed", { error });
      // The driver's message, which names the problem (wrong password, unknown tenant) but never the secret itself.
      const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
      database = cause instanceof Error ? cause.message.slice(0, 160) : "error";
    }
  }
  const healthy = config.env === "ok" && database === "ok" && tools > 0;
  return Response.json({ ok: healthy, ...config, database, tools }, { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
