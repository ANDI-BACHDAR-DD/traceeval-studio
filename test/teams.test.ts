import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { copyTeam, deleteTeam, nextVersion, saveTeam, teamInput, type TeamInput } from "@/lib/agents/team";
import { asServer } from "@/lib/db/client";
import { addStarterTeams, seedDemo } from "@/lib/demo/seed";
import { fieldsOf, toArgs, valuesOf } from "@/lib/mcp/form";
import type { Discovery } from "@/lib/mcp/outside";
import { connectServer, removeServer, setRisk } from "@/lib/mcp/servers";
import { inputSchema } from "@/lib/mcp/tools";
import { listTools, listWorkflows, loadWorkflow } from "@/lib/workspace";
import { admin, signUp } from "./support/fixtures";

let owner: string, demo: string;
const a = () => ({ id: demo, session: "a" });
const b = () => ({ id: demo, session: "b" });
beforeAll(async () => {
  [owner, demo] = [await signUp(), await signUp({ demo: true })];
  await asServer((tx) => addStarterTeams(tx, owner));
  await seedDemo({ userId: demo });
});
afterAll(() => admin.end());

const inputOf = (team: NonNullable<Awaited<ReturnType<typeof loadWorkflow>>>): TeamInput => teamInput.parse(team);

describe("a team", () => {
  test("gets a new version when its work changes, and none for a new name", async () => {
    const team = (await listWorkflows(owner))[0]!;
    const input = inputOf(team);
    expect(await saveTeam(owner, team.id, { ...input, name: "Renamed", enabledTools: [...input.enabledTools].reverse() })).toBe("v2.0");
    expect(await saveTeam(owner, team.id, { ...input, temperature: 0.5 })).toBe("v2.1");
    expect(await saveTeam(owner, team.id, { ...input, temperature: 0.5, enabledTools: [...input.enabledTools, "no_such_tool"] })).toBe("v2.1");
    expect(await saveTeam(owner, team.id, { ...input, temperature: 0.5, enabledTools: input.enabledTools.slice(1) })).toBe("v2.2");
    expect((await loadWorkflow(owner, team.id))!.enabledTools).toEqual(input.enabledTools.slice(1));
    expect([nextVersion("v1.9"), nextVersion("v1.10")]).toEqual(["v1.10", "v1.11"]);
  });

  test("that is a sample is copied, not changed, and the copy is private", async () => {
    const sample = (await listWorkflows(a()))[0]!;
    expect(await saveTeam(a(), sample.id, inputOf(sample)).catch((e) => e.code)).toBe("READ_ONLY");
    expect(await deleteTeam(a(), sample.id).catch((e) => e.code)).toBe("READ_ONLY");
    const [one, two] = [await copyTeam(a(), sample.id), await copyTeam(a(), sample.id)];
    const copy = (await loadWorkflow(a(), one))!;
    expect(copy).toMatchObject({ isSample: false, slug: "refund-resolution-copy", promptVersion: "v1.0", executorPrompt: sample.executorPrompt });
    expect((await loadWorkflow(a(), two))!.slug).toBe("refund-resolution-copy-2");
    expect((await loadWorkflow(a(), await copyTeam(a(), one)))!.slug).toBe("refund-resolution-copy-3");
    expect(await loadWorkflow(b(), one)).toBeNull();
    expect(await saveTeam(b(), one, inputOf(copy)).catch((e) => e.code)).toBe("READ_ONLY");
    await deleteTeam(a(), one);
    expect(await loadWorkflow(a(), one)).toBeNull();
    expect(await copyTeam(owner, sample.id).catch((e) => e.code)).toBe("NOT_FOUND");
  });

  test("needs instructions for every agent it has", () => {
    const team = { name: "Team", description: "", orchestrationMode: "PLANNER_EXECUTOR_VERIFIER", plannerPrompt: " ", executorPrompt: "Work.", verifierPrompt: "Check.", modelId: "gemini-3.6-flash", temperature: "0.3", maxSteps: "10", enabledTools: [] };
    expect(teamInput.safeParse(team).error?.issues.map((i) => i.path.join("."))).toEqual(["plannerPrompt"]);
    expect(teamInput.safeParse({ ...team, orchestrationMode: "SINGLE_REACT" }).data).toMatchObject({ temperature: 0.3, maxSteps: 10 });
    for (const wrong of [{ maxSteps: "31" }, { maxSteps: "2.5" }, { temperature: "warm" }, { modelId: "toString" }, { modelId: "gpt-1" }, { executorPrompt: "" }]) expect(teamInput.safeParse({ ...team, plannerPrompt: "Plan.", ...wrong }).success, JSON.stringify(wrong)).toBe(false);
  });
});

describe("tools of another server", () => {
  const offers = (server: string, ...names: string[]) => async (): Promise<Discovery> => ({ server, skipped: [], tools: names.map((name) => ({ name, description: `Does ${name}.`, inputSchema: { type: "object" } })) });
  const own = async (who: Parameters<typeof listTools>[0]) => (await listTools(who)).filter((t) => !t.isBuiltin).map((t) => [t.toolName, t.riskLevel]);

  test("arrive as high risk, keep the risk their owner chose, and are seen by nobody else", async () => {
    expect(await connectServer(a(), "https://mcp.one.example/mcp", offers("mcp-one", "search", "pay"))).toEqual({ added: ["search", "pay"], skipped: [] });
    expect(await own(a())).toEqual([["pay", "HIGH"], ["search", "HIGH"]]);
    const tools = await listTools(a());
    await setRisk(a(), tools.find((t) => t.toolName === "search")!.id, "LOW");
    await connectServer(a(), "https://mcp.one.example/mcp", offers("mcp-one", "search", "pay"));
    expect(await own(a())).toEqual([["search", "LOW"], ["pay", "HIGH"]]);
    expect([await own(b()), await own(owner)]).toEqual([[], []]);
    expect(await setRisk(b(), tools.find((t) => t.toolName === "pay")!.id, "LOW").catch((e) => e.code)).toBe("READ_ONLY");
    expect(await setRisk(a(), tools.find((t) => t.toolName === "issue_order_refund")!.id, "LOW").catch((e) => e.code)).toBe("READ_ONLY");
  });

  test("cannot take a name that is in use, and go when the server is disconnected", async () => {
    expect(await connectServer(a(), "https://mcp.two.example/mcp", offers("mcp-two", "search", "fetch"))).toEqual({ added: ["fetch"], skipped: [{ name: "search", reason: "mcp-one already has a tool of this name" }] });
    expect(await connectServer(a(), "https://x.example", offers("comms-gateway-mcp", "x1")).catch((e) => e.code)).toBe("NAME_TAKEN");
    expect(await connectServer(a(), "https://x.example", offers("x")).catch((e) => e.code)).toBe("NO_TOOLS");
    await removeServer(a(), "mcp-one");
    await removeServer(a(), "comms-gateway-mcp");
    expect(await own(a())).toEqual([["fetch", "HIGH"]]);
    expect(await listTools(a())).toHaveLength(11);
  });
});

describe("the form for arguments", () => {
  test("offers a field for each argument, and gives back what was typed", () => {
    const args = { order_id: "ORD-882", amount_usd: 120, reason: "Damaged item" };
    const fields = fieldsOf(inputSchema("issue_order_refund"), args);
    expect(fields.map((f) => [f.name, f.kind, f.required])).toEqual([["order_id", "text", true], ["amount_usd", "number", true], ["reason", "text", true]]);
    expect(toArgs(fields, valuesOf(fields, args))).toEqual({ args, errors: {} });
    expect(toArgs(fields, { ...valuesOf(fields, args), amount_usd: "60" }).args.amount_usd).toBe(60);
    expect(toArgs(fields, { order_id: "", amount_usd: "a lot", reason: "x" }).errors).toEqual({ order_id: "This is needed.", amount_usd: "Enter a number." });
  });

  test("knows lists of choices, long texts, yes and no, and falls back to JSON", () => {
    const fields = fieldsOf({ properties: { state: { type: "string", enum: ["OPEN", "CLOSED"] }, body: { type: "string", maxLength: 6000 }, draft: { type: "boolean" }, tags: { type: "array" }, any: {} } });
    expect(fields.map((f) => f.kind)).toEqual(["choice", "long", "boolean", "json", "json"]);
    expect(toArgs(fields, { state: "OPEN", body: "", draft: "false", tags: '["a"]', any: "{" })).toEqual({ args: { state: "OPEN", draft: false, tags: ["a"] }, errors: { any: "This is not valid JSON." } });
    expect(fieldsOf(null, { a: 1, b: { c: 2 }, d: "x" }).map((f) => f.kind)).toEqual(["number", "json", "text"]);
  });
});
