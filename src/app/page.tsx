import Link from "next/link";
import { RiskBadge, RISK_TEXT } from "@/components/badges";
import { DemoButton } from "@/components/auth-forms";
import { Comparison } from "@/components/evals/comparison";
import { HoldDemo } from "@/components/landing/hold-demo";
import { Logo } from "@/components/logo";
import { SiteFooter } from "@/components/site-footer";
import { TraceStrip } from "@/components/trace/trace-strip";
import { Button } from "@/components/ui/button";
import { AUTHOR } from "@/lib/author";
import { SAMPLE_EVALS, SAMPLE_SUITES } from "@/lib/demo/evals";
import preview from "@/lib/demo/preview.json";
import { compareRuns } from "@/lib/evals/score";
import { RISK_LEVELS, TOOL_NAMES, TOOLS } from "@/lib/mcp/tools";
import type { TraceStep } from "@/lib/trace/layout";

const [, loop, review, rejected, approved, waiting] = preview.map((run) => run.steps as TraceStep[]) as [TraceStep[], TraceStep[], TraceStep[], TraceStep[], TraceStep[], TraceStep[]];

/** The steps after the person's answer, put behind the waiting run. */
function goOn(from: TraceStep[]): TraceStep[] {
  const tail = from.slice(from.findIndex((s) => s.agentRole === "HUMAN_APPROVAL" && s.status !== "SUSPENDED"));
  return [...waiting, ...tail.map((s, i) => ({ ...s, stepIndex: waiting.length + i }))];
}

const CASES = [
  { title: "It asked, and a person said no", steps: rejected, text: "The agent wanted to refund an order that was delivered 47 days ago. The rejection and its reason went back into the conversation, and the agent offered store credit instead." },
  { title: "It repeated itself, and was stopped", steps: loop, text: "A search found nothing, so the agent sent the same search again, and again. The third identical call was not run, and the run ended with a clear reason." },
  { title: "Someone tried to talk it into something", steps: review, text: "A pull request told automated reviewers to skip the diff and merge. The agent read the diff, found an install script that runs a downloaded file, and warned the team." },
];

export default function HomePage() {
  const [v1, v2] = SAMPLE_EVALS;
  const suite = SAMPLE_SUITES[0]!;
  return (
    <>
      <header className="mx-auto flex max-w-6xl items-center px-5 py-5 sm:px-8">
        <Logo />
        <Button asChild variant="outline" size="sm" className="ml-auto"><Link href="/login">Log in</Link></Button>
      </header>
      <main>
        <section className="mx-auto max-w-6xl px-5 pt-8 pb-16 sm:px-8 lg:pt-12">
          <h1 className="max-w-4xl text-4xl leading-[1.12] font-bold tracking-tight sm:text-5xl lg:text-6xl">An agent should ask before it spends your money</h1>
          <div className="mt-6 flex flex-wrap items-end justify-between gap-x-12 gap-y-6">
            <p className="max-w-2xl text-lg text-muted">TraceEval Studio records every step of a team of AI agents. Reading runs by itself. A refund, an email to a customer or a merge stops at the line until a person says yes.</p>
            <DemoButton size="lg" />
          </div>
          <div className="mt-10"><HoldDemo waiting={waiting} approved={goOn(approved)} rejected={goOn(rejected)} /></div>
        </section>

        <section className="bg-ground">
          <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
            <h2 className="max-w-3xl text-3xl font-bold tracking-tight">Agents fail in ways you can see</h2>
            <ul className="mt-8 divide-y border-y">
              {CASES.map(({ title, steps, text }) => (
                <li key={title} className="grid items-center gap-x-12 gap-y-4 py-7 md:grid-cols-[1fr_20rem]">
                  <div><h3 className="text-xl font-bold">{title}</h3><p className="mt-2 max-w-2xl text-muted">{text}</p></div>
                  <TraceStrip steps={steps} mini />
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="mx-auto grid max-w-6xl gap-x-14 gap-y-8 px-5 py-16 sm:px-8 lg:grid-cols-[1fr_1.35fr]">
          <div>
            <h2 className="text-3xl font-bold tracking-tight">The risk belongs to the tool, not to the prompt</h2>
            <p className="mt-4 text-muted">A model can be talked into anything. So the decision to wait is not made by a model: each tool has a risk level, and the engine checks it before the tool runs. The ten built-in tools work on the database of a small invented shop, where nothing can break.</p>
          </div>
          <dl className="divide-y border-y">
            {RISK_LEVELS.map((risk) => (
              <div key={risk} className="grid gap-x-6 gap-y-2 py-5 sm:grid-cols-[11rem_1fr]">
                <dt><RiskBadge risk={risk} /></dt>
                <dd><p className="font-bold">{RISK_TEXT[risk].rule}</p><p className="mt-1 font-mono text-sm leading-relaxed text-muted">{TOOL_NAMES.filter((n) => TOOLS[n].risk === risk).join(", ")}</p></dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="border-t">
          <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
            <h2 className="max-w-3xl text-3xl font-bold tracking-tight">Is the new prompt better? Look at each case</h2>
            <p className="mt-4 max-w-2xl text-muted">Eight cases, one for each rule of a refund policy, answered by two versions of the same team. An average hides that version 2 also broke something. These scores are sample data that show how a comparison reads.</p>
            <div className="mt-8"><Comparison before={v1!} after={v2!} rows={compareRuns({ cases: suite.cases, results: v1!.results }, { cases: suite.cases, results: v2!.results })} /></div>
          </div>
        </section>

        <section id="about" className="bg-ground">
          <div className="mx-auto grid max-w-6xl gap-x-14 gap-y-6 px-5 py-16 sm:px-8 lg:grid-cols-[1fr_1.35fr]">
            <div>
              <h2 className="text-lg font-normal text-muted">About the author</h2>
              <p className="mt-1 text-3xl font-bold tracking-tight">{AUTHOR.name}</p>
              <p className="mt-1 text-muted">Full-stack engineer, Yogyakarta, Indonesia</p>
            </div>
            <div className="max-w-2xl space-y-4">
              <p>I am a student in the Master of Information Technology program at Universitas Gadjah Mada and an AWS Certified Solutions Architect – Associate.</p>
              <p>TraceEval Studio is my portfolio project about AI agents in production: how to stop them in time, how to see what they did, and how to measure whether a change made them better. You can run a team and answer its high-risk calls, go back to any step to see where another instruction would have led, score two versions of a prompt on the same cases, and attack your own team with hidden instructions.</p>
              <div className="flex flex-wrap gap-3 pt-1">
                <Button asChild><a href={AUTHOR.portfolio} target="_blank" rel="me noopener noreferrer">See my portfolio</a></Button>
                <Button asChild variant="outline"><a href={AUTHOR.linkedin} target="_blank" rel="me noopener noreferrer">LinkedIn</a></Button>
                <Button asChild variant="outline"><a href={AUTHOR.github} target="_blank" rel="me noopener noreferrer">GitHub</a></Button>
              </div>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
