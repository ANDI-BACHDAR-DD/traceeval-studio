import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { TeamForm } from "@/components/team-form";
import { MODELS } from "@/lib/agents/models";
import { requireMember } from "@/lib/auth";
import { listTools, loadWorkflow } from "@/lib/workspace";

export const metadata: Metadata = { title: "Edit team" };

export default async function EditTeamPage({ params }: PageProps<"/dashboard/agents/[id]/edit">) {
  const { id } = await params;
  const { user } = await requireMember(`/dashboard/agents/${id}`);
  const team = await loadWorkflow(user, id);
  if (!team) notFound();
  if (team.isSample) redirect(`/dashboard/agents/${id}`);
  const tools = (await listTools(user)).map((t) => ({ name: t.toolName, server: t.serverName, description: t.description, risk: t.riskLevel }));
  const { name, description, orchestrationMode, plannerPrompt, executorPrompt, verifierPrompt, modelId, temperature, maxSteps, enabledTools, promptVersion } = team;
  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Edit team</h1>
      <p className="mt-2 max-w-2xl text-lg text-muted">Runs keep the settings they were started with. Changing instructions, model, limits or tools makes a new version after {promptVersion}.</p>
      <TeamForm id={id} team={{ name, description, orchestrationMode, plannerPrompt, executorPrompt, verifierPrompt, modelId, temperature, maxSteps, enabledTools }} tools={tools} models={Object.entries(MODELS).map(([model, { label, note }]) => ({ id: model, label, note }))} />
    </>
  );
}
