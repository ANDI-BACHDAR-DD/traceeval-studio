import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import { AppError } from "../errors";
import { log } from "../log";
import { cleanJson, cleanText } from "../utils";
import type { ToolResult } from "./execute";
import { checkedUrl, safeFetch } from "./safe-fetch";
import { isToolName } from "./tools";

type Fetch = (input: string | URL, init?: RequestInit) => Promise<Response>;
export type FoundTool = { name: string; description: string; inputSchema: Record<string, unknown> };
export type Discovery = { server: string; tools: FoundTool[]; /** Tools that cannot be used here, with the reason. */ skipped: { name: string; reason: string }[] };

const TIMEOUT = { timeout: 20_000, maxTotalTimeout: 25_000 };
export const MAX_TOOLS = 30;

/** Connects with the current transport, and with the older SSE one when the server does not know it. */
async function withServer<T>(url: URL, fetch: Fetch, work: (client: Client) => Promise<T>): Promise<T> {
  const connect = async (make: () => StreamableHTTPClientTransport | SSEClientTransport) => {
    const client = new Client({ name: "traceeval-studio", version: "0.2.0" });
    try {
      await client.connect(make(), TIMEOUT);
      return client;
    } catch (error) {
      await client.close().catch(() => {});
      throw error;
    }
  };
  let client: Client;
  try {
    client = await connect(() => new StreamableHTTPClientTransport(url, { fetch }));
  } catch (error) {
    const status = (error as { code?: unknown }).code;
    if (typeof status !== "number" || status < 400 || status > 499 || status === 401 || status === 403) throw error;
    client = await connect(() => new SSEClientTransport(url, { fetch }));
  }
  try {
    return await work(client);
  } finally {
    await client.close().catch(() => {});
  }
}

/** What went wrong, in words. The details can hold an internal address, so they only go to the log. */
function explain(error: unknown): string {
  if (error instanceof AppError) return error.message;
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  const code = (cause as { code?: unknown }).code;
  if (code === "EPRIVATE") return "This address is not on the public internet.";
  if (code === "ENOTFOUND") return "There is no server at this address.";
  if (code === 401 || code === 403) return "This server asks for a sign-in, which is not supported.";
  log("warn", "mcp.outside_failed", { error });
  return "The server did not answer as an MCP server.";
}

/** "https://mcp.example.com/mcp" is called "mcp-example-com". */
export const serverName = (url: URL) => url.hostname.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");

export async function discover(address: string, fetch: Fetch = safeFetch()): Promise<Discovery> {
  const url = checkedUrl(address);
  const listed = await withServer(url, fetch, async (client) => (await client.listTools(undefined, TIMEOUT)).tools).catch((error: unknown) => { throw new AppError(502, "NO_MCP_SERVER", explain(error)); });
  const [tools, skipped]: [FoundTool[], Discovery["skipped"]] = [[], []];
  for (const { name, description, inputSchema } of listed) {
    const skip = (reason: string) => skipped.push({ name: cleanText(name, 80), reason });
    if (!/^[A-Za-z][A-Za-z0-9_-]{1,62}$/.test(name)) skip("its name has characters that models cannot use");
    else if (isToolName(name.toLowerCase().replaceAll("-", "_"))) skip("a built-in tool has this name");
    else if (JSON.stringify(inputSchema).length > 30_000) skip("its arguments are too long to describe");
    else if (tools.length === MAX_TOOLS) skip(`only ${MAX_TOOLS} tools of a server are taken`);
    else tools.push({ name, description: cleanText(description ?? "", 1000) || "No description.", inputSchema: cleanJson(inputSchema as Record<string, unknown>) });
  }
  return { server: serverName(url), tools, skipped };
}

/** One call. Whatever goes wrong is an answer for the agent, like a refusal of a built-in tool. */
export const callOutside = (fetch: Fetch = safeFetch()) => async (tool: { toolName: string; endpointUrl: string | null }, args: Record<string, unknown>): Promise<ToolResult> => {
  try {
    const result = await withServer(checkedUrl(tool.endpointUrl ?? ""), fetch, (client) => client.callTool({ name: tool.toolName, arguments: args }, undefined, TIMEOUT));
    const parts = (Array.isArray(result.content) ? result.content : []) as { type: string; text?: string }[];
    const text = cleanText(parts.map((p) => (p.type === "text" ? (p.text ?? "") : `[${p.type} left out]`)).join("\n"), 20_000);
    if (result.isError) return { ok: false, error: text || "The tool reported an error." };
    const structured = result.structuredContent as Record<string, unknown> | undefined;
    // Some servers send the same thing twice. The structured one is kept when it is small enough to read.
    return { ok: true, data: structured && JSON.stringify(structured).length <= 20_000 ? cleanJson(structured) : { text } };
  } catch (error) {
    return { ok: false, error: error instanceof McpError ? cleanText(error.message, 500) : explain(error) };
  }
};
