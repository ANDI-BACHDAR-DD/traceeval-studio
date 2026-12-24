import type { Metadata } from "next";
import { NewKey, RevokeKey } from "@/components/api/keys";
import { Snippets } from "@/components/api/snippets";
import { EmptyWorkspace } from "@/components/empty-workspace";
import { presetsFor } from "@/lib/agents/presets";
import { requireMember } from "@/lib/auth";
import { appUrl } from "@/lib/env";
import { formatAgo } from "@/lib/utils";
import { listKeys, listWorkflows } from "@/lib/workspace";

export const metadata: Metadata = { title: "API" };

const ANSWERS = [
  ["200", "The run is over. status is COMPLETED, FAILED or LOOP_DETECTED."],
  ["202", "It still works, or a high-risk call waits for a person. Ask status_url again, and send people to approve_url."],
  ["401", "The key is missing, wrong or revoked."],
  ["404", "No agent with this name in the workspace of the key."],
  ["409", "The agent has moved on from the version you sent."],
  ["422", "This Idempotency-Key was already used for another input."],
  ["429", "Too many runs. Retry-After says how many seconds to wait."],
] as const;

export default async function ApiPage({ searchParams }: PageProps<"/dashboard/api">) {
  const { user } = await requireMember("/dashboard/api");
  const [{ agent }, teams, keys] = await Promise.all([searchParams, listWorkflows(user), listKeys(user)]);
  const agents = teams.map((t) => ({ slug: t.slug, name: t.name, version: t.promptVersion, input: presetsFor(t.slug)[0]?.goal ?? "Describe the task here." }));
  return (
    <div className="space-y-12">
      <div>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">API</h1>
        <p className="mt-2 max-w-2xl text-lg text-muted">Every team has an address that a program can call. It returns the answer, the trace and the cost. A key starts runs, but it cannot approve anything: high-risk calls still wait for a person here.</p>
      </div>

      <section>
        <h2 className="mb-4 text-2xl font-bold tracking-tight">Keys</h2>
        <NewKey />
        {keys.length > 0 && (
          <ul className="mt-6 divide-y border-y">{keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 py-3.5">
              <div><p className={k.revokedAt ? "text-muted" : "font-bold"}>{k.name}</p><p className="text-sm text-muted"><span className="font-mono">{k.prefix}…</span>, made {formatAgo(k.createdAt)}, {k.lastUsedAt ? `last used ${formatAgo(k.lastUsedAt)}` : "never used"}</p></div>
              {k.revokedAt ? <p className="text-muted">Revoked {formatAgo(k.revokedAt)}</p> : <RevokeKey id={k.id} name={k.name} />}
            </li>
          ))}</ul>
        )}
        {user.isDemo && <p className="mt-4 max-w-2xl text-sm text-muted">A key made in the demo sees only what you made in this visit and the samples. It is deleted within a day or two.</p>}
      </section>

      <section>
        <h2 className="mb-4 text-2xl font-bold tracking-tight">Call a team</h2>
        {agents.length ? <Snippets base={appUrl()} agents={agents} chosen={typeof agent === "string" ? agent : agents[0]!.slug} /> : <EmptyWorkspace />}
      </section>

      <section>
        <h2 className="mb-4 text-2xl font-bold tracking-tight">What comes back</h2>
        <dl className="divide-y border-y">{ANSWERS.map(([code, text]) => <div key={code} className="grid gap-x-6 py-3 sm:grid-cols-[5rem_1fr]"><dt className="num font-bold">{code}</dt><dd>{text}</dd></div>)}</dl>
        <p className="mt-4 max-w-2xl text-sm text-muted">Send version to be sure which prompts answer. Send the same Idempotency-Key when you repeat a request that got no response, and no second run is started.</p>
      </section>
    </div>
  );
}
