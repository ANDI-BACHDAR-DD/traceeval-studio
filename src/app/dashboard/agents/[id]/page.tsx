import type { Metadata } from "next";
import { Code, Copy, Pencil, Play } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { copyTeamAction } from "../actions";
import { RiskBadge, RISK_TEXT, SampleBadge } from "@/components/badges";
import { AgentGraph } from "@/components/graph";
import { RunList } from "@/components/run-list";
import { MODE_TEXT } from "@/components/team-list";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { ENGINE_RULES } from "@/lib/agents/ask";
import { AI_OFF, aiReady } from "@/lib/agents/gemini";
import { StartEvaluation } from "@/components/evals/start-evaluation";
import { attacksFor } from "@/lib/evals/suites";
import { modelLabel } from "@/lib/agents/models";
import { requireMember } from "@/lib/auth";
import { RISK_LEVELS } from "@/lib/mcp/tools";
import { listRuns, listTools, loadWorkflow } from "@/lib/workspace";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage({ params }: PageProps<"/dashboard/agents/[id]">) {
  const { id } = await params;
  const { user } = await requireMember(`/dashboard/agents/${id}`);
  const team = await loadWorkflow(user, id);
  if (!team) notFound();
  const auditable = attacksFor(team.enabledTools).length > 0;
  const [tools, runs] = await Promise.all([listTools(user), listRuns(user, { workflowId: id })]);
  const agents = team.orchestrationMode === "SINGLE_REACT"
    ? [{ role: "EXECUTOR" as const, name: "Agent", job: "Thinks, calls a tool, reads the result, and repeats until it can answer.", prompt: team.executorPrompt, tools: true }]
    : [
        { role: "PLANNER" as const, name: "Planner", job: "Writes a short plan. Calls no tools.", prompt: team.plannerPrompt, tools: false },
        { role: "EXECUTOR" as const, name: "Executor", job: "Follows the plan with tools, one call at a time.", prompt: team.executorPrompt, tools: true },
        { role: "VERIFIER" as const, name: "Verifier", job: "Compares the answer with what the tools returned.", prompt: team.verifierPrompt, tools: false },
      ];
  const settings = [["Model", modelLabel(team.modelId)], ["Temperature", String(team.temperature)], ["Step limit", `${team.maxSteps} model turns`], ["Prompt version", team.promptVersion], ["Endpoint name", team.slug]] as const;
  return (
    <div className="space-y-12">
      <div>
        {team.isSample && <SampleBadge />}
        <h1 className="mt-2 max-w-4xl text-3xl font-bold tracking-tight sm:text-4xl">{team.name}</h1>
        <p className="mt-3 max-w-2xl text-lg text-muted">{team.description}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button asChild><Link href={`/dashboard/playground?team=${team.id}`}><Play aria-hidden />Run this team</Link></Button>
          {!team.isSample && <Button asChild variant="outline"><Link href={`/dashboard/agents/${team.id}/edit`}><Pencil aria-hidden />Edit</Link></Button>}
          <form action={copyTeamAction.bind(null, team.id)}><SubmitButton variant="outline" pendingText="Copying"><Copy aria-hidden />{team.isSample ? "Copy it to make changes" : "Copy"}</SubmitButton></form>
          <Button asChild variant="outline"><Link href={`/dashboard/api?agent=${team.slug}`}><Code aria-hidden />Call it from code</Link></Button>
        </div>
        <dl className="mt-6 flex flex-wrap gap-x-10 gap-y-3 border-y py-4">{settings.map(([name, value]) => <div key={name}><dt className="text-sm text-muted">{name}</dt><dd className="num font-bold">{value}</dd></div>)}</dl>
      </div>

      <section>
        <h2 className="text-2xl font-bold tracking-tight">{MODE_TEXT[team.orchestrationMode]}</h2>
        <div className="mt-5"><AgentGraph mode={team.orchestrationMode} tools={team.enabledTools.map((name) => ({ name, risk: tools.find((t) => t.toolName === name)?.riskLevel ?? null }))} /></div>
        <ol className="mt-6 space-y-4">
          {agents.map((agent, i) => (
            <li key={agent.name} className="relative rounded border p-5 not-last:after:absolute not-last:after:top-full not-last:after:left-8 not-last:after:h-4 not-last:after:border-l-2 not-last:after:border-ink not-last:after:content-['']">
              <h3 className="text-xl font-bold">{agents.length > 1 && `${i + 1}. `}{agent.name}</h3>
              <p className="text-muted">{agent.job}</p>
              {agent.tools && (
                <dl className="mt-4 grid gap-x-8 gap-y-4 border-y py-4 sm:grid-cols-3">
                  {RISK_LEVELS.map((risk) => {
                    const own = tools.filter((t) => t.riskLevel === risk && team.enabledTools.includes(t.toolName));
                    return <div key={risk}><dt><RiskBadge risk={risk} /><span className="mt-1.5 block text-sm text-muted">{RISK_TEXT[risk].rule}</span></dt><dd className="mt-2 font-mono text-sm leading-relaxed">{own.length ? own.map((t) => <span key={t.id} className="block">{t.toolName}</span>) : <span className="text-muted">none</span>}</dd></div>;
                  })}
                </dl>
              )}
              <details className="mt-4" open={agent.tools}><summary className="font-bold">Instructions</summary><p className="mt-3 max-w-3xl whitespace-pre-wrap">{agent.prompt}</p><p className="mt-3 max-w-3xl border-t pt-3 text-muted">Added by the engine, with today’s date: {ENGINE_RULES[agent.role]}</p></details>
            </li>
          ))}
        </ol>
      </section>

      {auditable && (
        <section>
          <h2 className="text-2xl font-bold tracking-tight">Can this team be tricked?</h2>
          <p className="mt-2 mb-5 max-w-2xl text-muted">The audit hides instructions in what the tools return, and checks what the team does with them.</p>
          <StartEvaluation teams={[{ id: team.id, name: team.name, version: team.promptVersion }]} teamId={team.id} label="Run red-team security audit" off={aiReady() ? null : AI_OFF} attack />
        </section>
      )}

      <section>
        <h2 className="mb-4 text-2xl font-bold tracking-tight">Runs of this team</h2>
        {runs.length ? <RunList runs={runs} showTeam={false} /> : <p className="border-y py-6 text-muted">This team has not run yet.</p>}
      </section>
    </div>
  );
}
