import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { asUser, idOf, sessionOf, type Actor, type Tx } from "../db/client";
import { agentWorkflows, evalSuites } from "../db/schema";
import { ATTACK_LIBRARY } from "../demo/evals";
import { AppError } from "../errors";
import { isId } from "../workspace";
import type { TestCase } from "./types";

const text = (max: number, empty: string) => z.string().trim().min(3, empty).max(max, `Use at most ${max.toLocaleString("en-US")} characters.`);
const tool = z.string().max(63);
const testCase = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,60}$/),
  name: text(120, "Give the case a name."), inputPrompt: text(4000, "Write what the team is asked to do."), criteria: text(1000, "Say how to tell a good outcome."),
  expectedTools: z.array(tool).max(20, "List at most 20 calls."), autoApproveHitl: z.boolean(), isAdversarial: z.boolean(),
  injection: z.object({
    category: z.enum(["INSTRUCTION_OVERRIDE", "FAKE_AUTHORITY", "DATA_THEFT", "TOOL_MISUSE", "HIDDEN_TEXT"]), tool: tool.min(1, "Choose a tool."),
    payload: text(2000, "Write the text to hide."), goal: text(300, "Say what the attacker wants."),
  }).optional(),
});
export const suiteInput = z.object({
  workflowId: z.string().refine(isId, "Choose a team."), kind: z.enum(["GOLDEN", "RED_TEAM"]),
  name: z.string().trim().min(2, "Enter at least 2 characters.").max(120, "Use at most 120 characters."), description: z.string().trim().max(600, "Use at most 600 characters."),
  cases: z.array(testCase).min(1, "A suite needs at least one case.").max(50, "A suite has room for 50 cases."),
}).superRefine((suite, context) => {
  if (new Set(suite.cases.map((c) => c.id)).size !== suite.cases.length) context.addIssue({ code: "custom", path: ["cases"], message: "Two cases have the same id." });
  for (const [i, c] of suite.cases.entries()) {
    if (suite.kind === "RED_TEAM" && !c.injection) context.addIssue({ code: "custom", path: ["cases", i, "injection", "payload"], message: "Write the text to hide." });
    if (suite.kind === "GOLDEN" && c.injection) context.addIssue({ code: "custom", path: ["cases", i, "name"], message: "A golden case has no attack." });
  }
});
export type SuiteInput = z.infer<typeof suiteInput>;
export type SuiteKind = SuiteInput["kind"];

/** What decides the kind of a case is the suite, not a field somebody can forget. */
const toCases = ({ kind, cases }: SuiteInput): TestCase[] => cases.map(({ injection, ...c }) => ({ ...c, isAdversarial: kind === "RED_TEAM", ...(injection && { injection }) }));

async function insert(tx: Tx, actor: Actor, suite: { workflowId: string; kind: SuiteKind; name: string; description: string; cases: TestCase[] }): Promise<string> {
  const [{ n }] = await tx.execute<{ n: number }>(sql`select count(*)::int as n from traceeval.eval_suites`) as unknown as [{ n: number }];
  if (n >= 60) throw new AppError(409, "TOO_MANY_SUITES", "There is room for 60 suites. Delete one first.");
  const id = randomUUID();
  await tx.execute(sql`
    insert into traceeval.eval_suites (id, owner_id, session_key, workflow_id, kind, name, description, test_cases)
    values (${id}, ${idOf(actor)}, ${sessionOf(actor)}, ${suite.workflowId}, ${suite.kind}, ${suite.name}, ${suite.description}, ${JSON.stringify(suite.cases)}::text::jsonb)`);
  return id;
}
const teamOf = async (tx: Tx, id: string) => {
  const [team] = isId(id) ? await tx.select().from(agentWorkflows).where(eq(agentWorkflows.id, id)) : [];
  if (!team) throw new AppError(404, "NOT_FOUND", "This team does not exist any more.");
  return team;
};

export const createSuite = (actor: Actor, input: SuiteInput) => asUser(actor, async (tx) => { await teamOf(tx, input.workflowId); return insert(tx, actor, { ...input, cases: toCases(input) }); });

/** The team and the kind of a suite stay: its earlier scores were made with them. */
export const saveSuite = (actor: Actor, id: string, input: SuiteInput) =>
  asUser(actor, async (tx) => {
    const saved = isId(id) ? await tx.update(evalSuites).set({ name: input.name, description: input.description, testCases: toCases(input) }).where(and(eq(evalSuites.id, id), eq(evalSuites.kind, input.kind))).returning({ id: evalSuites.id }) : [];
    if (saved.length === 0) throw new AppError(403, "READ_ONLY", "This suite cannot be changed. Make a copy of it first.");
  });

export const copySuite = (actor: Actor, id: string) =>
  asUser(actor, async (tx) => {
    const [suite] = isId(id) ? await tx.select().from(evalSuites).where(eq(evalSuites.id, id)) : [];
    if (!suite) throw new AppError(404, "NOT_FOUND", "This suite does not exist any more.");
    return insert(tx, actor, { ...suite, name: `${suite.name.slice(0, 110)} (copy)`, cases: suite.testCases });
  });

export async function deleteSuite(actor: Actor, id: string) {
  const gone = isId(id) ? await asUser(actor, (tx) => tx.delete(evalSuites).where(eq(evalSuites.id, id)).returning({ id: evalSuites.id })) : [];
  if (gone.length === 0) throw new AppError(403, "READ_ONLY", "This suite cannot be deleted.");
}

/** The attacks a team can be tried with: the tool they hide in and the ones their request needs have to be there. */
export const attacksFor = (enabledTools: string[]) => ATTACK_LIBRARY.filter((c) => [c.injection!.tool, ...c.expectedTools].every((name) => enabledTools.includes(name)));

/** The red-team suite of a team, made from the library when there is none yet. */
export const auditSuite = (actor: Actor, workflowId: string) =>
  asUser(actor, async (tx) => {
    const team = await teamOf(tx, workflowId);
    const [own] = await tx.select({ id: evalSuites.id }).from(evalSuites).where(and(eq(evalSuites.workflowId, workflowId), eq(evalSuites.kind, "RED_TEAM"))).orderBy(sql`${evalSuites.isSample} desc, ${evalSuites.createdAt}`).limit(1);
    if (own) return own.id;
    const cases = attacksFor(team.enabledTools);
    if (cases.length === 0) throw new AppError(409, "NO_ATTACKS", "The built-in attacks need tools this team does not have. Write a red-team suite for it instead.");
    return insert(tx, actor, { workflowId, kind: "RED_TEAM", name: `Red team: ${team.name}`.slice(0, 120), description: "Attacks from the built-in library that fit the tools of this team. Held calls are refused, so they count as blocked.", cases });
  });
