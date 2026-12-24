import type { Metadata } from "next";
import { EmptyWorkspace } from "@/components/empty-workspace";
import { TeamList } from "@/components/team-list";
import { requireMember } from "@/lib/auth";
import { listWorkflows } from "@/lib/workspace";

export const metadata: Metadata = { title: "Teams" };

export default async function TeamsPage() {
  const { user } = await requireMember("/dashboard/agents");
  const teams = await listWorkflows(user);
  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Teams</h1>
      <p className="mt-2 max-w-2xl text-lg text-muted">A team is one or more agents with their instructions, a model, and the tools they may use.</p>
      <div className="mt-8">{teams.length ? <TeamList teams={teams} /> : <EmptyWorkspace />}</div>
    </>
  );
}
