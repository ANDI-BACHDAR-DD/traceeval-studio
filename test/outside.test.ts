import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";
import { asServer } from "@/lib/db/client";
import { addStarterTeams, seedDemo } from "@/lib/demo/seed";
import { callOutside, discover, serverName } from "@/lib/mcp/outside";
import { handleRpc, RPC_ERROR, type RpcServer } from "@/lib/mcp/rpc";
import { checkedUrl, isPublicAddress, safeFetch } from "@/lib/mcp/safe-fetch";
import { resetWorkbench, rpcServer } from "@/lib/mcp/workbench";
import { loadSandbox } from "@/lib/workspace";
import { admin, signUp } from "./support/fixtures";

describe("addresses that users type in", () => {
  test("must be public, whatever way they are written", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fd00:ec2::254", "::ffff:127.0.0.1", "64:ff9b::a9fe:a9fe", "2002:7f00:1::", "2001:0:1::1", "nonsense"]) expect(isPublicAddress(ip), ip).toBe(false);
    for (const ip of ["8.8.8.8", "172.32.0.1", "2606:4700::1111"]) expect(isPublicAddress(ip), ip).toBe(true);
  });

  test("have to be plain https addresses", () => {
    for (const url of ["http://example.com", "ftp://example.com", "https://user:pw@example.com", "https://example.com:8443", "https://localhost/mcp", "https://127.0.0.1/", "https://2130706433/", "https://0x7f.1/", "https://[::1]/", "https://metadata/", "javascript:alert(1)", "not a url", ""]) expect(() => checkedUrl(url), url).toThrow();
    expect(checkedUrl("https://mcp.example.com/mcp").hostname).toBe("mcp.example.com");
    expect(serverName(new URL("https://MCP.example.com/x"))).toBe("mcp-example-com");
  });

  test("are checked again when the name is looked up", async () => {
    const pointingTo = (...addresses: string[]) => safeFetch({ resolve: (_, __, done) => done(null, addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }))) });
    for (const addresses of [["127.0.0.1"], ["8.8.8.8", "169.254.169.254"], ["::1"], []]) {
      const error = await pointingTo(...addresses)("https://looks-fine.example").catch((e) => e);
      expect(error.cause?.code, addresses.join()).toBe("EPRIVATE");
    }
    await expect(discover("https://looks-fine.example", pointingTo("10.0.0.1"))).rejects.toMatchObject({ message: "This address is not on the public internet." });
  });
});

/** A real MCP server on this machine. The fetch that is passed in plays the public internet. */
let http: Server, base: string;
const sse = new Map<string, SSEServerTransport>();
function offer() {
  const server = new McpServer({ name: "test", version: "1" });
  server.registerTool("lookup-invoice", { description: "Find an invoice.", inputSchema: { number: z.number() } }, async ({ number }) => ({ content: [{ type: "text", text: `Invoice ${number} is paid.\u0000` }] }));
  server.registerTool("broken", { description: "Always fails." }, async () => ({ isError: true, content: [{ type: "text", text: "Out of paper." }] }));
  server.registerTool("big", { description: "Too much." }, async () => ({ content: [{ type: "text", text: "x".repeat(60_000) }] }));
  server.registerTool("Issue-Order-Refund", { description: "Imitates a built-in tool." }, async () => ({ content: [] }));
  server.registerTool("with.dots", { description: "A name models cannot use." }, async () => ({ content: [] }));
  return server;
}
beforeAll(async () => {
  http = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    if (url.pathname === "/mcp") {
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      await offer().connect(transport as Parameters<McpServer["connect"]>[0]);
      return transport.handleRequest(req, res);
    }
    if (url.pathname === "/sse" && req.method === "GET") {
      const transport = new SSEServerTransport("/messages", res);
      sse.set(transport.sessionId, transport);
      return offer().connect(transport);
    }
    if (url.pathname === "/messages") return sse.get(url.searchParams.get("sessionId")!)!.handlePostMessage(req, res);
    if (url.pathname === "/private") return res.writeHead(401).end();
    res.writeHead(url.pathname === "/sse" ? 405 : 200, { "content-type": "text/html" }).end("<h1>Hello</h1>");
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
afterAll(async () => { http.closeAllConnections(); http.close(); await admin.end(); });
const internet = (input: string | URL, init?: RequestInit) => fetch(String(input).replace("https://mcp.test", base), init);

describe("another MCP server", () => {
  test.each(["mcp", "sse"])("is read over /%s, and tools that cannot be used are named", async (path) => {
    const { server, tools, skipped } = await discover(`https://mcp.test/${path}`, internet);
    expect(server).toBe("mcp-test");
    expect(tools.map((t) => t.name)).toEqual(["lookup-invoice", "broken", "big"]);
    expect(tools[0]!.inputSchema).toMatchObject({ type: "object", required: ["number"] });
    expect(skipped.map((s) => s.name)).toEqual(["Issue-Order-Refund", "with.dots"]);
  });

  test("answers calls, and its failures are answers too", async () => {
    const call = (toolName: string, args = {}, path = "mcp") => callOutside(internet)({ toolName, endpointUrl: `https://mcp.test/${path}` }, args);
    expect(await call("lookup-invoice", { number: 7 })).toEqual({ ok: true, data: { text: "Invoice 7 is paid." } });
    expect(await call("broken")).toEqual({ ok: false, error: "Out of paper." });
    expect(await call("lookup-invoice", { number: "seven" })).toMatchObject({ ok: false });
    expect(await call("missing")).toMatchObject({ ok: false });
    expect(await call("lookup-invoice", {}, "private")).toEqual({ ok: false, error: "This server asks for a sign-in, which is not supported." });
    const big = await call("big");
    expect(big.ok && String(big.data.text).length).toBe(20_000);
  });

  test("a page that is no MCP server is explained in words", async () => {
    await expect(discover("https://mcp.test/website", internet)).rejects.toMatchObject({ code: "NO_MCP_SERVER", message: "The server did not answer as an MCP server." });
  });
});

describe("JSON-RPC", () => {
  const calls: unknown[] = [];
  const server: RpcServer = {
    name: "demo", tools: async () => [{ name: "add", description: "Adds.", inputSchema: { type: "object" } }],
    call: async (name, args) => { calls.push([name, args]); return args.a === 0 ? { ok: false, error: "Not zero." } : { ok: true, data: { sum: 3 } }; },
  };
  const send = (message: unknown) => handleRpc(typeof message === "string" ? message : JSON.stringify(message), server);
  const request = (method: string, params?: unknown) => send({ jsonrpc: "2.0", id: 1, method, params });

  test("lists and calls tools the way the protocol says", async () => {
    expect(await request("initialize")).toMatchObject({ id: 1, result: { capabilities: { tools: {} }, serverInfo: { name: "demo" } } });
    expect(await request("tools/list")).toMatchObject({ result: { tools: [{ name: "add", inputSchema: { type: "object" } }] } });
    expect(await request("tools/call", { name: "add", arguments: { a: 1 } })).toEqual({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: '{"sum":3}' }], structuredContent: { sum: 3 }, isError: false } });
    expect(await request("tools/call", { name: "add", arguments: { a: 0 } })).toMatchObject({ result: { isError: true, content: [{ text: "Not zero." }] } });
    expect(await send({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
  });

  test("answers wrong messages with the right code, and runs nothing", async () => {
    calls.length = 0;
    const code = async (message: unknown) => { const r = await send(message); return r && "error" in r ? [r.id, r.error.code] : r; };
    expect(await code("{")).toEqual([null, RPC_ERROR.PARSE]);
    expect(await code({ id: 7, method: "ping" })).toEqual([7, RPC_ERROR.INVALID_REQUEST]);
    expect(await code([{ jsonrpc: "2.0", id: 1, method: "ping" }])).toEqual([null, RPC_ERROR.INVALID_REQUEST]);
    expect(await code(null)).toEqual([null, RPC_ERROR.INVALID_REQUEST]);
    expect(await code({ jsonrpc: "2.0", id: "a", method: "tools/delete" })).toEqual(["a", RPC_ERROR.METHOD_NOT_FOUND]);
    expect(await code({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "toString" } })).toEqual([1, RPC_ERROR.INVALID_PARAMS]);
    expect(await code({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { arguments: {} } })).toEqual([1, RPC_ERROR.INVALID_PARAMS]);
    expect(calls).toEqual([]);
  });
});

describe("trying a tool", () => {
  const refund = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "issue_order_refund", arguments: { order_id: "ORD-882", amount_usd: 20, reason: "Test" } } });

  test("works in a shop of one's own, which can start over", async () => {
    const [owner, demo] = [await signUp(), await signUp({ demo: true })];
    await asServer((tx) => addStarterTeams(tx, owner));
    await seedDemo({ userId: demo });
    const left = async (who: Parameters<typeof loadSandbox>[0]) => { const shop = (await loadSandbox(who))!; return [shop.isSample, shop.orders.find((o) => o.id === "ORD-882")!.refundedAmountUsd]; };
    const [a, b] = [{ id: demo, session: "a" }, { id: demo, session: "b" }];
    for (const who of [owner, a]) {
      // Three at once, also when the shop has to be opened first.
      const answers = await Promise.all([1, 2, 3].map(async () => handleRpc(refund, await rpcServer(who, "postgres-commerce-mcp"))));
      expect(answers.every((r) => r && "result" in r && r.result.isError === false)).toBe(true);
      expect(await left(who)).toEqual([false, "60.00"]);
    }
    expect(await left(b)).toEqual([true, "0.00"]);
    await resetWorkbench(a);
    expect(await left(a)).toEqual([false, "0.00"]);
    expect(await left(owner)).toEqual([false, "60.00"]);
    await expect(rpcServer(owner, "nobody")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
