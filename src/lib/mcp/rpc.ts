import { z } from "zod";
import type { ToolResult } from "./execute";

/** What the Model Context Protocol asks of a server that has tools: JSON-RPC 2.0 with a handful of methods. */
export const PROTOCOL_VERSION = "2025-11-25";
const id = z.union([z.string().max(100), z.int()]);
const message = z.object({ jsonrpc: z.literal("2.0"), id: id.optional(), method: z.string().min(1).max(100), params: z.record(z.string(), z.unknown()).optional() });
const callParams = z.object({ name: z.string().min(1).max(100), arguments: z.record(z.string(), z.unknown()).default({}) });

export type RpcId = z.infer<typeof id> | null;
export type RpcResponse = { jsonrpc: "2.0"; id: RpcId } & ({ result: Record<string, unknown> } | { error: { code: number; message: string } });
export type RpcServer = {
  name: string;
  tools: () => Promise<{ name: string; description: string; inputSchema: Record<string, unknown> }[]>;
  call: (name: string, args: Record<string, unknown>) => Promise<ToolResult>;
};

export const RPC_ERROR = { PARSE: -32700, INVALID_REQUEST: -32600, METHOD_NOT_FOUND: -32601, INVALID_PARAMS: -32602 } as const;
const fail = (rpcId: RpcId, code: number, text: string): RpcResponse => ({ jsonrpc: "2.0", id: rpcId, error: { code, message: text } });

/**
 * Answers one message. Null for a notification, which gets no answer. A tool that refuses is a result with isError, because
 * the model should read it; an unknown tool is a protocol error, because the caller is wrong.
 */
export async function handleRpc(body: string, server: RpcServer): Promise<RpcResponse | null> {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return fail(null, RPC_ERROR.PARSE, "This is not JSON.");
  }
  const parsed = message.safeParse(raw);
  if (!parsed.success) {
    const known = id.safeParse((raw as { id?: unknown } | null)?.id);
    return fail(known.success ? known.data : null, RPC_ERROR.INVALID_REQUEST, Array.isArray(raw) ? "Send one message at a time." : "This is not a JSON-RPC 2.0 request.");
  }
  const { id: rpcId, method, params } = parsed.data;
  if (rpcId === undefined) return null;
  const done = (result: Record<string, unknown>): RpcResponse => ({ jsonrpc: "2.0", id: rpcId, result });

  switch (method) {
    case "initialize": return done({ protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: server.name, version: "1.0.0" } });
    case "ping": return done({});
    case "tools/list": return done({ tools: await server.tools() });
    case "tools/call": {
      const call = callParams.safeParse(params);
      if (!call.success) return fail(rpcId, RPC_ERROR.INVALID_PARAMS, "tools/call needs a name and arguments.");
      if (!(await server.tools()).some((t) => t.name === call.data.name)) return fail(rpcId, RPC_ERROR.INVALID_PARAMS, `Unknown tool: ${call.data.name}`);
      const result = await server.call(call.data.name, call.data.arguments);
      return done(result.ok
        ? { content: [{ type: "text", text: JSON.stringify(result.data) }], structuredContent: result.data, isError: false }
        : { content: [{ type: "text", text: result.error }], isError: true });
    }
    default: return fail(rpcId, RPC_ERROR.METHOD_NOT_FOUND, `This server does not know ${method}.`);
  }
}
