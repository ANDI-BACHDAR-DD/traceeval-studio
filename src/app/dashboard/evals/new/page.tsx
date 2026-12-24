import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SuiteForm } from "@/components/evals/suite-form";
import { requireMember } from "@/lib/auth";
import { listWorkflows } from "@/lib/workspace";

export const metadata: Metadata = { title: "New suite" };

export default async function NewSuitePage() {
  const { user } = await requireMember("/dashboard/evals/new");
  const teams = await listWorkflows(user);
  if (teams.length === 0) redirect("/dashboard/agents");
  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">New suite</h1>
      <p className="mt-2 max-w-2xl text-lg text-muted">Write the cases a team must get right. Run them again after every change to its prompts.</p>
      <SuiteForm id={null} suite={null} teams={teams.map((t) => ({ id: t.id, name: t.name, tools: t.enabledTools }))} />
    </>
  );
}
