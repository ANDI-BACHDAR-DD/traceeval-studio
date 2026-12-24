"use client";

import { useState } from "react";
import { snippets } from "@/lib/snippets";
import { cn } from "@/lib/utils";
import { controlStyles, Field } from "../ui/field";
import { CopyButton } from "./keys";

type Agent = { slug: string; name: string; version: string; input: string };

export function Snippets({ base, agents, chosen }: { base: string; agents: Agent[]; chosen: string }) {
  const [slug, setSlug] = useState(chosen);
  const [language, setLanguage] = useState<"curl" | "typescript">("curl");
  const agent = agents.find((a) => a.slug === slug) ?? agents[0]!;
  const code = snippets(base, agent.slug, agent.version, agent.input)[language];
  return (
    <div>
      <div className="max-w-md"><Field id="agent" label="Team">{(p) => <select {...p} value={agent.slug} onChange={(e) => setSlug(e.target.value)} className={cn(controlStyles, "h-11")}>{agents.map((a) => <option key={a.slug} value={a.slug}>{a.name}, {a.version}</option>)}</select>}</Field></div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Language" className="flex gap-5">{([["curl", "cURL"], ["typescript", "TypeScript"]] as const).map(([id, name]) => <button key={id} type="button" aria-pressed={language === id} onClick={() => setLanguage(id)} className="border-b-2 border-transparent text-muted hover:text-ink aria-pressed:border-brand aria-pressed:text-ink">{name}</button>)}</div>
        <CopyButton text={code} label="Copy code" />
      </div>
      {/* The round brackets of B612 Mono look square, which would change the meaning of code. */}
      <pre tabIndex={0} aria-label="Example code" className="mt-3 max-h-[32rem] overflow-auto rounded bg-ground p-4 text-sm leading-relaxed" style={{ fontFamily: "ui-monospace, Menlo, Consolas, monospace" }}>{code}</pre>
    </div>
  );
}
