import type { Metadata } from "next";
import { EmptyWorkspace } from "@/components/empty-workspace";
import { Playground } from "@/components/run/playground";
import { AI_OFF, aiReady } from "@/lib/agents/gemini";
import { modelLabel } from "@/lib/agents/models";
import { presetsFor } from "@/lib/agents/presets";
import { requireMember } from "@/lib/auth";
import { formatAgo } from "@/lib/utils";
import { listWorkflows, viewRun } from "@/lib/workspace";

export const metadata: Metadata = { title: "Playground" };

export default async function PlaygroundPage({ searchParams }: PageProps<"/dashboard/playground">) {
  const { team, run: runId } = await searchParams;
  const { user } = await requireMember("/dashboard/playground");
  const [teams, run] = await Promise.all([listWorkflows(user), typeof runId === "string" ? viewRun(user, runId) : null]);
  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Playground</h1>
      <p className="mt-2 max-w-2xl text-lg text-muted">Give a team a task and watch it work. Every run gets a fresh copy of the shop, so nothing you try can break something else.</p>
      <div className="mt-8">
        {teams.length === 0 ? <EmptyWorkspace /> : (
          <Playground
            teams={teams.map((t) => ({ id: t.id, name: t.name, about: `${modelLabel(t.modelId)}, at most ${t.maxSteps} model turns, prompts ${t.promptVersion}`, presets: presetsFor(t.slug) }))}
            chosen={teams.find((t) => t.id === (run?.workflowId ?? team))?.id ?? teams[0]!.id} running={run} ago={run ? formatAgo(new Date(run.createdAt)) : ""} off={aiReady() ? null : AI_OFF}
          />
        )}
      </div>
    </>
  );
}
