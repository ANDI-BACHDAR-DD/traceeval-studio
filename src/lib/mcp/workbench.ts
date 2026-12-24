import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { asServer, asUser, idOf, sessionOf, type Actor } from "../db/client";
import { sandboxes } from "../db/schema";
import { AppError } from "../errors";
import { openSandbox } from "../sandbox/open";
import { listTools } from "../workspace";
import { executeTool } from "./execute";
import type { RpcServer } from "./rpc";
import { callOutside } from "./outside";

const findWorkbench = (actor: Actor) => asUser(actor, async (tx) => (await tx.select({ id: sandboxes.id }).from(sandboxes).where(eq(sandboxes.isWorkbench, true)))[0]?.id);

/** The shop a person tries tools in, opened on first use. Runs never touch it. */
export async function workbench(actor: Actor): Promise<string> {
  const id = await findWorkbench(actor);
  if (id) return id;
  await asServer((tx) => openSandbox(tx, { id: randomUUID(), ownerId: idOf(actor), sessionKey: sessionOf(actor), isWorkbench: true, now: new Date() })).catch((error: unknown) => {
    // Two first calls at once: the index lets one of them open the shop, and both use it.
    if ((error as { cause?: { code?: string } }).cause?.code !== "23505") throw error;
  });
  return (await findWorkbench(actor))!;
}

export async function resetWorkbench(actor: Actor) {
  await asUser(actor, (tx) => tx.delete(sandboxes).where(and(eq(sandboxes.isWorkbench, true), eq(sandboxes.ownerId, idOf(actor)), sql`${sandboxes.sessionKey} is not distinct from ${sessionOf(actor)}`)));
  await workbench(actor);
}

/** One of a person's servers, spoken to in JSON-RPC. The person is the one calling, so high-risk tools do not wait for another yes. */
export async function rpcServer(actor: Actor, name: string): Promise<RpcServer> {
  const own = (await listTools(actor)).filter((t) => t.serverName === name);
  if (own.length === 0) throw new AppError(404, "NOT_FOUND", "There is no such server.");
  return {
    name,
    tools: async () => own.map((t) => ({ name: t.toolName, description: t.description, inputSchema: t.inputSchema })),
    call: async (toolName, args) => {
      const tool = own.find((t) => t.toolName === toolName)!;
      if (!tool.isBuiltin) return callOutside()(tool, args);
      const sandboxId = await workbench(actor);
      return asUser(actor, (tx) => executeTool(toolName, args, { tx, sandboxId, now: new Date() }));
    },
  };
}
