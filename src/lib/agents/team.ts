import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { asUser, idOf, sessionOf, type Actor } from "../db/client";
import { agentWorkflows } from "../db/schema";
import { AppError } from "../errors";
import { isId, listTools } from "../workspace";
import type { WorkflowConfig } from "./config";
import { MODELS } from "./models";
import { configOf } from "./samples";

const prompt = z.string().trim().max(12_000, "Use at most 12,000 characters.");
export const teamInput = z.object({
  name: z.string().trim().min(2, "Enter at least 2 characters.").max(120, "Use at most 120 characters."),
  description: z.string().trim().max(600, "Use at most 600 characters."),
  orchestrationMode: z.enum(["PLANNER_EXECUTOR_VERIFIER", "SINGLE_REACT"]),
  plannerPrompt: prompt, executorPrompt: prompt.min(1, "The agent needs instructions."), verifierPrompt: prompt,
  modelId: z.string().refine((id) => Object.hasOwn(MODELS, id), "Choose a model from the list."),
  temperature: z.coerce.number("Enter a number.").min(0, "Between 0 and 2.").max(2, "Between 0 and 2.").multipleOf(0.01, "Use at most two decimals."),
  maxSteps: z.coerce.number("Enter a number.").int("Enter a whole number.").min(1, "Between 1 and 30.").max(30, "Between 1 and 30."),
  enabledTools: z.array(z.string().max(63)).max(60),
}).superRefine((team, context) => {
  if (team.orchestrationMode === "SINGLE_REACT") return;
  for (const [field, who] of [["plannerPrompt", "planner"], ["verifierPrompt", "verifier"]] as const) if (!team[field]) context.addIssue({ code: "custom", path: [field], message: `The ${who} needs instructions.` });
});
export type TeamInput = z.infer<typeof teamInput>;

/** "v1.9" becomes "v1.10": two numbers, not a decimal. */
export const nextVersion = (version: string) => version.replace(/\d+$/, (minor) => String(Number(minor) + 1));
const sameConfig = (a: WorkflowConfig, b: WorkflowConfig) => JSON.stringify([configOf(a), [...a.enabledTools].sort()]) === JSON.stringify([{ ...configOf(b), enabledTools: a.enabledTools }, [...b.enabledTools].sort()]);

/** Saves a team. The version goes up only when something changed that decides how a run goes. */
export async function saveTeam(actor: Actor, id: string, input: TeamInput): Promise<string> {
  const known = new Set((await listTools(actor)).map((t) => t.toolName));
  // A tool that was removed in the meantime is dropped, not an error.
  const enabledTools = [...new Set(input.enabledTools)].filter((name) => known.has(name));
  return asUser(actor, async (tx) => {
    // FOR UPDATE applies the update policy as well, so a sample is not found here.
    const [team] = isId(id) ? await tx.select().from(agentWorkflows).where(eq(agentWorkflows.id, id)).for("update") : [];
    if (!team) throw new AppError(403, "READ_ONLY", "This team cannot be changed. Make a copy of it first.");
    const next = { ...input, enabledTools };
    const promptVersion = sameConfig(team, { ...next, promptVersion: team.promptVersion }) ? team.promptVersion : nextVersion(team.promptVersion);
    await tx.update(agentWorkflows).set({ ...next, promptVersion }).where(eq(agentWorkflows.id, id));
    return promptVersion;
  });
}

/** A copy of one's own to change, also of a sample. */
export async function copyTeam(actor: Actor, id: string): Promise<string> {
  return asUser(actor, async (tx) => {
    const [team] = isId(id) ? await tx.select().from(agentWorkflows).where(eq(agentWorkflows.id, id)) : [];
    if (!team) throw new AppError(404, "NOT_FOUND", "This team does not exist any more.");
    const teams = await tx.select({ slug: agentWorkflows.slug }).from(agentWorkflows);
    if (teams.length >= 30) throw new AppError(409, "TOO_MANY_TEAMS", "There is room for 30 teams. Delete one first.");
    const base = team.slug.replace(/-copy(-\d+)?$/, "").slice(0, 70);
    let slug = `${base}-copy`;
    for (let n = 2; teams.some((t) => t.slug === slug); n++) slug = `${base}-copy-${n}`;
    const copy = randomUUID();
    await tx.execute(sql`
      insert into traceeval.agent_workflows (id, owner_id, session_key, name, slug, description, orchestration_mode, planner_prompt, executor_prompt, verifier_prompt, model_id, temperature, max_steps, enabled_tools, prompt_version)
      select ${copy}, ${idOf(actor)}, ${sessionOf(actor)}, left(name, 110) || ' (copy)', ${slug}, description, orchestration_mode, planner_prompt, executor_prompt, verifier_prompt, model_id, temperature, max_steps, enabled_tools, 'v1.0'
      from traceeval.agent_workflows where id = ${id}`);
    return copy;
  });
}

export async function deleteTeam(actor: Actor, id: string) {
  const gone = isId(id) ? await asUser(actor, (tx) => tx.delete(agentWorkflows).where(and(eq(agentWorkflows.id, id), eq(agentWorkflows.isSample, false))).returning({ id: agentWorkflows.id })) : [];
  if (gone.length === 0) throw new AppError(403, "READ_ONLY", "This team cannot be deleted.");
}
