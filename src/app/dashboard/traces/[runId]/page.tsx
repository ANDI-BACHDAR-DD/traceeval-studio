import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RunScreen } from "@/components/run/run-screen";
import { AI_OFF, aiReady } from "@/lib/agents/gemini";
import { requireMember } from "@/lib/auth";
import { formatAgo } from "@/lib/utils";
import { viewRun } from "@/lib/workspace";

export const metadata: Metadata = { title: "Run" };

export default async function RunPage({ params }: PageProps<"/dashboard/traces/[runId]">) {
  const { runId } = await params;
  const { user } = await requireMember(`/dashboard/traces/${runId}`);
  const run = await viewRun(user, runId);
  if (!run) notFound();
  return <RunScreen key={run.id} initial={run} ago={formatAgo(new Date(run.createdAt))} off={aiReady() ? null : AI_OFF} path="run" />;
}
