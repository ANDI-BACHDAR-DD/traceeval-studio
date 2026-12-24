import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { SuiteForm } from "@/components/evals/suite-form";
import { requireMember } from "@/lib/auth";
import { listWorkflows, loadSuite } from "@/lib/workspace";

export const metadata: Metadata = { title: "Edit suite" };

export default async function EditSuitePage({ params }: PageProps<"/dashboard/evals/[id]/edit">) {
  const { id } = await params;
  const { user } = await requireMember(`/dashboard/evals/${id}`);
  const [suite, teams] = await Promise.all([loadSuite(user, id), listWorkflows(user)]);
  if (!suite) notFound();
  if (suite.isSample) redirect(`/dashboard/evals/${id}`);
  const { workflowId, kind, name, description, cases } = suite;
  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Edit suite</h1>
      <p className="mt-2 max-w-2xl text-lg text-muted">Results keep the cases they were made with. A case you change here is left out when old and new results are compared.</p>
      <SuiteForm id={id} suite={{ workflowId, kind, name, description, cases }} teams={teams.map((t) => ({ id: t.id, name: t.name, tools: t.enabledTools }))} />
    </>
  );
}
