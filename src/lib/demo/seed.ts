import { createHash } from "node:crypto";
import { and, eq, lt, or } from "drizzle-orm";
import { configOf, SAMPLE_WORKFLOWS } from "../agents/samples";
import { asServer, type Tx } from "../db/client";
import { agentRuns, agentWorkflows, apiKeys, evalRuns, evalSuites, mcpTools, profiles, sandboxes } from "../db/schema";
import { summarize } from "../evals/score";
import { openSandbox } from "../sandbox/open";
import { SAMPLE_EVALS, SAMPLE_SUITES } from "./evals";
import { Recorder } from "./recorder";
import { SAMPLE_RUNS } from "./runs";

export const DEMO_EMAIL = "demo@traceeval.dev";
export const DEMO_WORKSPACE = "FinOps & Customer Support Autonomous Ops";

const [MINUTE, DAY] = [60_000, 86_400_000];

/** The same id after every rebuild, so a page someone has open keeps working. Shaped like a version 4 UUID. */
export function stableId(name: string): string {
  const h = createHash("sha256").update(name).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * The workspace behind the demo button. Rebuilt when it is older than `olderThanMinutes`, so "delivered six days ago"
 * stays true. The row lock makes visitors who arrive together share one rebuild. Returns whether it rebuilt.
 */
export async function seedDemo({ userId, olderThanMinutes, now = new Date() }: { userId: string; olderThanMinutes?: number; now?: Date }): Promise<boolean> {
  return asServer(async (tx) => {
    const [profile] = await tx.select().from(profiles).where(eq(profiles.id, userId)).for("update");
    if (!profile) throw new Error("The demo profile does not exist yet");
    if (olderThanMinutes && profile.demoSeededAt && now.getTime() - profile.demoSeededAt.getTime() < olderThanMinutes * MINUTE) return false;
    await clearDemo(tx, userId, now);
    await build(tx, userId, now);
    await tx.update(profiles).set({ workspaceName: DEMO_WORKSPACE, demoSeededAt: now }).where(eq(profiles.id, userId));
    return true;
  });
}

/** The samples start over. What a visitor made goes after a day. Samples are updated in place where visitors' runs point to them. */
async function clearDemo(tx: Tx, userId: string, now: Date) {
  const yesterday = new Date(now.getTime() - DAY);
  await tx.delete(mcpTools).where(and(eq(mcpTools.ownerId, userId), lt(mcpTools.createdAt, yesterday)));
  await tx.delete(apiKeys).where(and(eq(apiKeys.ownerId, userId), lt(apiKeys.createdAt, yesterday)));
  for (const table of [evalRuns, agentRuns, sandboxes, evalSuites, agentWorkflows]) {
    const old = lt(table.createdAt, yesterday);
    // Workflows and suites keep their row: deleting one would take a visitor's own runs of it along.
    const samples = table === agentWorkflows || table === evalSuites ? undefined : eq(table.isSample, true);
    await tx.delete(table).where(and(eq(table.ownerId, userId), or(samples, and(eq(table.isSample, false), old))));
  }
}

async function build(tx: Tx, userId: string, now: Date) {
  const id = (kind: string, key: string) => stableId(`demo-${kind}:${userId}:${key}`);
  const ago = (minutes: number) => new Date(now.getTime() - minutes * MINUTE);

  for (const { slug, name, description, ...config } of SAMPLE_WORKFLOWS) {
    const values = { name, description, ...config, enabledTools: [...config.enabledTools] };
    await tx.insert(agentWorkflows).values({ id: id("workflow", slug), ownerId: userId, slug, ...values, isSample: true, createdAt: ago(14 * 24 * 60) })
      .onConflictDoUpdate({ target: agentWorkflows.id, set: values });
  }

  const sandboxId = id("sandbox", "main");
  await openSandbox(tx, { id: sandboxId, ownerId: userId, isSample: true, now });
  for (const run of SAMPLE_RUNS) {
    const recorder = await Recorder.start(tx, { id: id("run", run.key), ownerId: userId, workflowId: id("workflow", run.workflow), sandboxId, config: configOf(run.config), goal: run.goal, startedAt: ago(run.minutesAgo) });
    await run.play(recorder);
  }

  for (const [i, { key, workflow, cases, ...suite }] of SAMPLE_SUITES.entries()) {
    const values = { ...suite, testCases: cases };
    await tx.insert(evalSuites).values({ id: id("suite", key), ownerId: userId, workflowId: id("workflow", workflow), ...values, isSample: true, createdAt: ago(10 * 24 * 60 - i) })
      .onConflictDoUpdate({ target: evalSuites.id, set: values });
  }
  await tx.insert(evalRuns).values(SAMPLE_EVALS.map(({ suite, promptVersion, modelId, daysAgo, results }) => ({
    id: id("eval", `${suite}:${promptVersion}`), ownerId: userId, suiteId: id("suite", suite), workflowId: id("workflow", SAMPLE_SUITES.find((s) => s.key === suite)!.workflow),
    promptVersion, modelId, ...summarize(results), resultsBreakdown: results, testCases: SAMPLE_SUITES.find((s) => s.key === suite)!.cases, isSample: true, createdAt: ago(daysAgo * 24 * 60),
  })));
}

/** For a new account: the three teams to start from, as the person's own, their suites, and a shop to try them on. */
export async function addStarterTeams(tx: Tx, userId: string, now = new Date()) {
  const [first] = await tx.select({ id: agentWorkflows.id }).from(agentWorkflows).where(eq(agentWorkflows.ownerId, userId)).limit(1);
  if (first) return;
  const teams = new Map<string, string>();
  for (const { slug, name, description, ...config } of SAMPLE_WORKFLOWS) {
    const id = crypto.randomUUID();
    await tx.insert(agentWorkflows).values({ id, ownerId: userId, slug, name, description, ...config, enabledTools: [...config.enabledTools], createdAt: now });
    teams.set(slug, id);
  }
  // Without scores: those of the demo are samples, and this account's own come from running them.
  for (const [i, { key: _, workflow, cases, ...suite }] of SAMPLE_SUITES.entries()) await tx.insert(evalSuites).values({ ownerId: userId, workflowId: teams.get(workflow)!, ...suite, testCases: cases, createdAt: new Date(now.getTime() - i) });
  await openSandbox(tx, { id: crypto.randomUUID(), ownerId: userId, isWorkbench: true, now });
}
