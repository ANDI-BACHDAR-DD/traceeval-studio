import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RiskBadge, RISK_TEXT, SampleBadge } from "@/components/badges";
import { RunList } from "@/components/run-list";
import { MODE_TEXT } from "@/components/team-list";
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
  const [tools, runs] = await Promise.all([listTools(user), listRuns(user, { workflowId: id })]);
  const agents = team.orchestrationMode === "SINGLE_REACT"
    ? [{ name: "Agent", job: "Thinks, calls a tool, reads the result, and repeats until it can answer.", prompt: team.executorPrompt, tools: true }]
    : [
        { name: "Planner", job: "Writes a short plan. Calls no tools.", prompt: team.plannerPrompt, tools: false },
        { name: "Executor", job: "Follows the plan with tools, one call at a time.", prompt: team.executorPrompt, tools: true },
        { name: "Verifier", job: "Compares the answer with what the tools returned.", prompt: team.verifierPrompt, tools: false },
      ];
  const settings = [["Model", modelLabel(team.modelId)], ["Temperature", String(team.temperature)], ["Step limit", `${team.maxSteps} model turns`], ["Prompt version", team.promptVersion], ["Endpoint name", team.slug]] as const;
  return (
    <div className="space-y-12">
      <div>
        {team.isSample && <SampleBadge />}
        <h1 className="mt-2 max-w-4xl text-3xl font-bold tracking-tight sm:text-4xl">{team.name}</h1>
        <p className="mt-3 max-w-2xl text-lg text-muted">{team.description}</p>
        <dl className="mt-6 flex flex-wrap gap-x-10 gap-y-3 border-y py-4">{settings.map(([name, value]) => <div key={name}><dt className="text-sm text-muted">{name}</dt><dd className="num font-bold">{value}</dd></div>)}</dl>
      </div>

      <section>
        <h2 className="text-2xl font-bold tracking-tight">{MODE_TEXT[team.orchestrationMode]}</h2>
        <ol className="mt-5 space-y-4">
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
              <details className="mt-4" open={agent.tools}><summary className="font-bold">Instructions</summary><p className="mt-3 max-w-3xl whitespace-pre-wrap">{agent.prompt}</p></details>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h2 className="mb-4 text-2xl font-bold tracking-tight">Runs of this team</h2>
        {runs.length ? <RunList runs={runs} showTeam={false} /> : <p className="border-y py-6 text-muted">This team has not run yet.</p>}
      </section>
    </div>
  );
}
