import { and, eq, sql } from "drizzle-orm";
import { asUser, idOf, sessionOf, type Actor } from "../db/client";
import { mcpTools } from "../db/schema";
import { AppError } from "../errors";
import { isId } from "../workspace";
import { discover, type Discovery } from "./outside";
import { SERVERS, type RiskLevel } from "./tools";

const MAX_OWN_TOOLS = 100;

/**
 * Adds the tools of somebody else's server. All of them start as high risk: what a server says about its own tools is a
 * claim, and only the person who connects it can judge that. Connecting again refreshes descriptions and keeps the risk.
 */
export async function connectServer(actor: Actor, address: string, find: (address: string) => Promise<Discovery> = discover): Promise<{ added: string[]; skipped: Discovery["skipped"] }> {
  const { server, tools, skipped } = await find(address.trim());
  if (Object.hasOwn(SERVERS, server)) throw new AppError(409, "NAME_TAKEN", "This server has the name of a built-in one.");
  if (tools.length === 0 && skipped.length === 0) throw new AppError(422, "NO_TOOLS", "The server answered, but it offers no tools.");
  const added: string[] = [];
  await asUser(actor, async (tx) => {
    // One connection at a time per person, so the limit holds.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`mcp:${idOf(actor)}:${sessionOf(actor) ?? ""}`}))`);
    const own = await tx.select({ name: mcpTools.toolName, server: mcpTools.serverName, url: mcpTools.endpointUrl }).from(mcpTools).where(eq(mcpTools.isBuiltin, false));
    let room = MAX_OWN_TOOLS - own.length;
    for (const tool of tools) {
      const known = own.find((t) => t.name === tool.name);
      const schema = JSON.stringify(tool.inputSchema);
      if (known && known.url !== address.trim()) { skipped.push({ name: tool.name, reason: `${known.server} already has a tool of this name` }); continue; }
      if (known) await tx.execute(sql`update traceeval.mcp_tools set description = ${tool.description}, input_schema = ${schema}::text::jsonb where not is_builtin and tool_name = ${tool.name}`);
      else if (room-- <= 0) { skipped.push({ name: tool.name, reason: `there is room for ${MAX_OWN_TOOLS} tools` }); continue; }
      else await tx.execute(sql`
        insert into traceeval.mcp_tools (owner_id, session_key, server_name, tool_name, description, risk_level, input_schema, endpoint_url)
        values (${idOf(actor)}, ${sessionOf(actor)}, ${server}, ${tool.name}, ${tool.description}, 'HIGH', ${schema}::text::jsonb, ${address.trim()})`);
      added.push(tool.name);
    }
  });
  return { added, skipped };
}

export async function setRisk(actor: Actor, toolId: string, risk: RiskLevel) {
  const changed = isId(toolId) ? await asUser(actor, (tx) => tx.update(mcpTools).set({ riskLevel: risk }).where(and(eq(mcpTools.id, toolId), eq(mcpTools.isBuiltin, false))).returning({ id: mcpTools.id })) : [];
  if (changed.length === 0) throw new AppError(403, "READ_ONLY", "The risk of a built-in tool cannot be changed.");
}

export const removeServer = (actor: Actor, server: string) => asUser(actor, (tx) => tx.delete(mcpTools).where(and(eq(mcpTools.serverName, server), eq(mcpTools.isBuiltin, false))));
