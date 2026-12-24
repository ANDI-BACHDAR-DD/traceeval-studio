import { limitTools } from "@/lib/agents/limits";
import { forMembers } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { handleRpc } from "@/lib/mcp/rpc";
import { rpcServer } from "@/lib/mcp/workbench";

export const maxDuration = 60;

/** The tool inspector's end of the wire: Model Context Protocol messages, one per request, for one server. */
export const POST = forMembers<RouteContext<"/api/mcp/[server]">>(async (request, { params }, user) => {
  await limitTools(user, request.headers);
  const body = await request.text();
  if (body.length > 100_000) throw new AppError(413, "TOO_LARGE", "This request is too large.");
  const answer = await handleRpc(body, await rpcServer(user, (await params).server));
  return answer ? Response.json(answer, { headers: { "Cache-Control": "no-store" } }) : new Response(null, { status: 202 });
});
