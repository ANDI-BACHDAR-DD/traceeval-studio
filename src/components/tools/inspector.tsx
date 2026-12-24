"use client";

import { LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { removeServerAction, setRiskAction } from "@/app/dashboard/mcp/actions";
import { fieldsOf, toArgs, valuesOf, type Values } from "@/lib/mcp/form";
import type { RiskLevel } from "@/lib/mcp/tools";
import { cn, formatMs } from "@/lib/utils";
import { RiskBadge, RISK_TEXT } from "../badges";
import { problemOf } from "../run/use-run";
import { Button } from "../ui/button";
import { controlStyles, Field, FormMessage } from "../ui/field";
import { ArgsFields } from "./args-fields";

export type InspectedTool = { id: string; server: string; name: string; description: string; risk: RiskLevel; schema: Record<string, unknown>; outside: boolean; example: Record<string, unknown> };
type Answer = { json: unknown; ms: number; failed: boolean };

const Json = ({ label, value }: { label: string; value: unknown }) => (
  <div className="min-w-0">
    <h4 className="text-sm text-muted">{label}</h4>
    <pre tabIndex={0} className="mt-1 max-h-96 overflow-auto rounded border bg-ground px-3 py-2 font-mono text-sm leading-relaxed whitespace-pre-wrap break-words">{JSON.stringify(value, null, 2)}</pre>
  </div>
);

/** All tools on the left, one of them on the right: what it takes, the message that is sent, and the message that comes back. */
export function ToolInspector({ tools, about }: { tools: InspectedTool[]; about: Record<string, string> }) {
  const [id, setId] = useState(tools[0]!.id);
  const detail = useRef<HTMLDivElement>(null);
  const tool = tools.find((t) => t.id === id) ?? tools[0]!;
  const choose = (next: string) => {
    setId(next);
    // On a narrow screen the details are below the list.
    if (window.innerWidth < 1024) requestAnimationFrame(() => detail.current?.scrollIntoView({ block: "start" }));
  };
  return (
    <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[21rem_1fr]">
      <div className="space-y-7">
        {[...new Set(tools.map((t) => t.server))].map((server) => (
          <div key={server}>
            <h3 className="font-mono break-words">{server}</h3>
            <p className="text-sm text-muted">{about[server] ?? "Connected by you."}</p>
            <ul className="mt-2 divide-y border-y">
              {tools.filter((t) => t.server === server).map((t) => (
                <li key={t.id}><button type="button" aria-pressed={t.id === tool.id} onClick={() => choose(t.id)} className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 border-l-4 border-transparent py-2.5 pr-2 pl-2.5 text-left hover:bg-ground aria-pressed:border-brand aria-pressed:bg-ground">
                  <span className="min-w-0 font-mono text-sm break-all">{t.name}</span><RiskBadge risk={t.risk} />
                </button></li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div ref={detail} className="min-w-0 scroll-mt-4"><ToolDetail key={tool.id} tool={tool} /></div>
    </div>
  );
}

function ToolDetail({ tool }: { tool: InspectedTool }) {
  const router = useRouter();
  const fields = fieldsOf(tool.schema);
  const [values, setValues] = useState<Values>(() => valuesOf(fields, tool.example));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [changing, startChanging] = useTransition();
  const message = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool.name, arguments: toArgs(fields, values).args } };

  async function send(event: FormEvent) {
    event.preventDefault();
    const { errors: wrong } = toArgs(fields, values);
    setErrors(wrong);
    if (Object.keys(wrong).length) return;
    setBusy(true);
    setProblem(null);
    setAnswer(null);
    const started = performance.now();
    try {
      const response = await fetch(`/api/mcp/${encodeURIComponent(tool.server)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(message) });
      const trouble = await problemOf(response);
      if (trouble) return setProblem(trouble.message);
      const json = (await response.json()) as { result?: { isError?: boolean }; error?: unknown };
      setAnswer({ json, ms: performance.now() - started, failed: !!json.error || !!json.result?.isError });
      // The shop further down may have changed.
      if (!tool.outside) router.refresh();
    } catch {
      setProblem("The connection was lost. Check your network, then try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h3 className="font-mono text-xl break-words">{tool.name}</h3>
      <p className="mt-1 max-w-2xl">{tool.description}</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2"><RiskBadge risk={tool.risk} /><span className="text-muted">{RISK_TEXT[tool.risk].rule}</span></div>
      {tool.outside && (
        <div className="mt-5 flex flex-wrap items-end gap-4 border-y py-4">
          <Field id="risk" label="Risk you see in it">{(p) => (
            <select {...p} value={tool.risk} disabled={changing} onChange={(e) => { const risk = e.target.value as RiskLevel; startChanging(async () => { setProblem((await setRiskAction(tool.id, risk)).error ?? null); }); }} className={cn(controlStyles, "h-11 w-auto pr-8")}>
              <option value="HIGH">High, wait for me</option><option value="MEDIUM">Medium, run at once</option><option value="LOW">Low, run at once</option>
            </select>
          )}</Field>
          <Button variant="outline" disabled={changing} onClick={() => startChanging(() => removeServerAction(tool.server))}>Disconnect {tool.server}</Button>
        </div>
      )}
      <form onSubmit={send} className="mt-6 grid gap-x-8 gap-y-6 xl:grid-cols-2" noValidate>
        <div>
          <ArgsFields id="arg" fields={fields} values={values} errors={errors} onChange={setValues} />
          <Button type="submit" disabled={busy} className="mt-5">{busy ? <><LoaderCircle className="animate-spin" aria-hidden />Calling</> : "Call the tool"}</Button>
          <p className="mt-3 text-sm text-muted">{tool.outside ? "This sends the message to the other server." : "It works in a shop of your own, away from the runs."}{tool.risk === "HIGH" && " You are the person here, so it does not wait for another yes."}</p>
        </div>
        <div className="min-w-0 space-y-5">
          <Json label="Request" value={message} />
          <div aria-live="polite">
            {problem && <FormMessage>{problem}</FormMessage>}
            {answer && <Json label={`Response after ${formatMs(answer.ms)}${answer.failed ? ", refused" : ""}`} value={answer.json} />}
          </div>
        </div>
      </form>
    </div>
  );
}
