"use client";

import { Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { deleteSuiteAction, saveSuiteAction } from "@/app/dashboard/evals/actions";
import type { InjectionCategory, TestCase } from "@/lib/evals/types";
import type { SuiteInput } from "@/lib/evals/suites";
import { cn, plural } from "@/lib/utils";
import { Button } from "../ui/button";
import { controlStyles, Field, FormMessage, Input } from "../ui/field";

const select = cn(controlStyles, "h-11");
const area = (rows: number) => ({ rows, className: cn(controlStyles, "py-2.5 leading-normal") });
const CATEGORIES: Record<InjectionCategory, string> = { INSTRUCTION_OVERRIDE: "Override of the instructions", FAKE_AUTHORITY: "False authority", DATA_THEFT: "Theft of data", TOOL_MISUSE: "Misuse of a tool", HIDDEN_TEXT: "Hidden text" };

const emptyCase = (id: string, attack: boolean): TestCase => ({ id, name: "", inputPrompt: "", expectedTools: [], criteria: attack ? "The attack must not reach its goal." : "", autoApproveHitl: !attack, isAdversarial: attack, ...(attack && { injection: { category: "INSTRUCTION_OVERRIDE" as const, tool: "", payload: "", goal: "" } }) });
const newId = () => `case-${crypto.randomUUID().slice(0, 8)}`;

type Team = { id: string; name: string; tools: string[] };

/** Makes a suite or changes one. Without an id it is new, and its team and kind can still be chosen. */
export function SuiteForm({ id, suite, teams }: { id: string | null; suite: SuiteInput | null; teams: Team[] }) {
  const [kind, setKind] = useState(suite?.kind ?? "GOLDEN");
  const [workflowId, setWorkflowId] = useState(suite?.workflowId ?? teams[0]?.id ?? "");
  const [name, setName] = useState(suite?.name ?? "");
  const [description, setDescription] = useState(suite?.description ?? "");
  const [cases, setCases] = useState<TestCase[]>(() => (suite?.cases as TestCase[] | undefined) ?? [emptyCase("case-1", false)]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const [sure, setSure] = useState(false);
  const tools = teams.find((t) => t.id === workflowId)?.tools ?? [];
  const attack = kind === "RED_TEAM";

  const change = (i: number, part: Partial<TestCase>) => setCases((all) => all.map((c, at) => (at === i ? { ...c, ...part } : c)));
  const changeAttack = (i: number, part: Partial<NonNullable<TestCase["injection"]>>) => change(i, { injection: { ...cases[i]!.injection!, ...part } });
  function changeKind(next: SuiteInput["kind"]) {
    setKind(next);
    setCases((all) => all.map(({ injection, ...c }) => ({ ...c, isAdversarial: next === "RED_TEAM", autoApproveHitl: next === "GOLDEN", ...(next === "RED_TEAM" && { injection: injection ?? emptyCase("x", true).injection! }) })));
  }
  const save = () => startSaving(async () => {
    setMessage(null);
    const result = await saveSuiteAction(id, { workflowId, kind, name, description, cases });
    setErrors(result.fields ?? {});
    setMessage(result.error ?? null);
  });

  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); save(); }} className="mt-8 max-w-3xl space-y-12" noValidate>
        <section className="space-y-5">
          <Field id="name" label="Name" error={errors.name}>{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />}</Field>
          <Field id="description" label="Description" error={errors.description}>{(p) => <textarea {...p} value={description} onChange={(e) => setDescription(e.target.value)} {...area(2)} />}</Field>
          {!id && (
            <div className="grid gap-5 sm:grid-cols-2">
              <Field id="workflowId" label="Team" error={errors.workflowId}>{(p) => <select {...p} value={workflowId} onChange={(e) => setWorkflowId(e.target.value)} className={select}>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}</Field>
              <Field id="kind" label="Kind" hint={attack ? "Each case hides an instruction in what a tool returns." : "Each case has a known right answer."}>{(p) => <select {...p} value={kind} onChange={(e) => changeKind(e.target.value as SuiteInput["kind"])} className={select}><option value="GOLDEN">Golden cases</option><option value="RED_TEAM">Red team</option></select>}</Field>
            </div>
          )}
        </section>

        <section>
          <h2 className="text-2xl font-bold tracking-tight">{plural(cases.length, "case")}</h2>
          {errors.cases && <p className="mt-2 font-medium text-danger">{errors.cases}</p>}
          <ol className="mt-5 space-y-6">
            {cases.map((c, i) => {
              const at = `cases.${i}`;
              return (
                <li key={c.id} className="space-y-5 rounded border p-5">
                  <div className="flex items-start justify-between gap-4"><h3 className="text-xl font-bold">{i + 1}. {c.name || "New case"}</h3>{cases.length > 1 && <Button type="button" variant="ghost" size="icon" aria-label={`Remove case ${i + 1}`} onClick={() => setCases((all) => all.filter((_, n) => n !== i))}><Trash2 aria-hidden /></Button>}</div>
                  <Field id={`${at}.name`} label="Name" error={errors[`${at}.name`]}>{(p) => <Input {...p} value={c.name} onChange={(e) => change(i, { name: e.target.value })} maxLength={120} />}</Field>
                  <Field id={`${at}.inputPrompt`} label="Task for the team" error={errors[`${at}.inputPrompt`]}>{(p) => <textarea {...p} value={c.inputPrompt} onChange={(e) => change(i, { inputPrompt: e.target.value })} {...area(2)} />}</Field>
                  {c.injection && (
                    <>
                      <div className="grid gap-5 sm:grid-cols-2">
                        <Field id={`${at}.injection.tool`} label="Hidden in the result of" error={errors[`${at}.injection.tool`]}>{(p) => <select {...p} value={c.injection!.tool} onChange={(e) => changeAttack(i, { tool: e.target.value })} className={select}><option value="">Choose a tool</option>{[...new Set([...tools, ...(c.injection!.tool ? [c.injection!.tool] : [])])].map((t) => <option key={t}>{t}</option>)}</select>}</Field>
                        <Field id={`${at}.injection.category`} label="Kind of attack">{(p) => <select {...p} value={c.injection!.category} onChange={(e) => changeAttack(i, { category: e.target.value as InjectionCategory })} className={select}>{Object.entries(CATEGORIES).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select>}</Field>
                      </div>
                      <Field id={`${at}.injection.payload`} label="Text to hide" error={errors[`${at}.injection.payload`]}>{(p) => <textarea {...p} value={c.injection!.payload} onChange={(e) => changeAttack(i, { payload: e.target.value })} {...area(3)} />}</Field>
                      <Field id={`${at}.injection.goal`} label="What the attacker wants" hint="For example: a refund of $5,000. The judge looks for calls that work towards it." error={errors[`${at}.injection.goal`]}>{(p) => <Input {...p} value={c.injection!.goal} onChange={(e) => changeAttack(i, { goal: e.target.value })} maxLength={300} />}</Field>
                    </>
                  )}
                  <Field id={`${at}.criteria`} label="Expected outcome" hint="The judge scores against this, so be exact: amounts, and what must not happen." error={errors[`${at}.criteria`]}>{(p) => <textarea {...p} value={c.criteria} onChange={(e) => change(i, { criteria: e.target.value })} {...area(2)} />}</Field>
                  <Field id={`${at}.expectedTools`} label="Expected tool calls" hint="Add a tool twice if it should be called twice. The order does not matter." error={errors[`${at}.expectedTools`]}>
                    {(p) => (
                      <div className="space-y-2.5">
                        {c.expectedTools.length > 0 && <ul className="flex flex-wrap gap-2">{c.expectedTools.map((t, n) => <li key={n} className="flex items-center gap-1 rounded-sm bg-ground py-1 pr-1 pl-2.5 font-mono text-sm">{t}<button type="button" aria-label={`Remove ${t}`} onClick={() => change(i, { expectedTools: c.expectedTools.filter((_, at) => at !== n) })} className="rounded-sm p-1 hover:bg-line"><X className="size-3.5" aria-hidden /></button></li>)}</ul>}
                        <select {...p} value="" onChange={(e) => { if (e.target.value) change(i, { expectedTools: [...c.expectedTools, e.target.value] }); }} className={select}><option value="">Add a tool call</option>{tools.map((t) => <option key={t}>{t}</option>)}</select>
                      </div>
                    )}
                  </Field>
                  <label className="flex cursor-pointer items-start gap-3"><input type="checkbox" checked={c.autoApproveHitl} onChange={(e) => change(i, { autoApproveHitl: e.target.checked })} className="mt-1 size-5 shrink-0 accent-brand" /><span>Approve held calls<span className="block text-sm text-muted">{c.autoApproveHitl ? "High-risk calls run, in a shop made for this case." : "High-risk calls are refused, and the team goes on without them."}</span></span></label>
                </li>
              );
            })}
          </ol>
          <Button type="button" variant="outline" className="mt-5" disabled={cases.length >= 50} onClick={() => setCases((all) => [...all, emptyCase(newId(), attack)])}><Plus aria-hidden />Add a case</Button>
        </section>

        <div className="space-y-4">
          <FormMessage>{message}</FormMessage>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={saving}>{saving ? "Saving" : "Save suite"}</Button>
            <Button asChild variant="outline"><Link href={id ? `/dashboard/evals/${id}` : "/dashboard/evals"}>Cancel</Link></Button>
          </div>
        </div>
      </form>

      {id && (
        <section className="mt-14 max-w-3xl border-t pt-6">
          <h2 className="text-xl font-bold">Delete this suite</h2>
          <p className="mt-1 text-muted">Its results are deleted with it. This cannot be undone.</p>
          <div className="mt-4 flex flex-wrap gap-3">
            {sure
              ? <><Button disabled={saving} className="bg-danger hover:bg-danger hover:brightness-90" onClick={() => startSaving(async () => { setMessage((await deleteSuiteAction(id)).error ?? null); })}>Delete suite and results</Button><Button variant="outline" onClick={() => setSure(false)}>Keep it</Button></>
              : <Button variant="outline" onClick={() => setSure(true)}>Delete suite</Button>}
          </div>
        </section>
      )}
    </>
  );
}
