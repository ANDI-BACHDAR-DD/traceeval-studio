import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EvalScreen } from "@/components/evals/eval-screen";
import { AI_OFF, aiReady } from "@/lib/agents/gemini";
import { requireMember } from "@/lib/auth";
import { formatAgo } from "@/lib/utils";
import { viewEvaluation } from "@/lib/workspace";

export const metadata: Metadata = { title: "Evaluation" };

export default async function EvaluationPage({ params }: PageProps<"/dashboard/evals/runs/[evalId]">) {
  const { evalId } = await params;
  const { user } = await requireMember(`/dashboard/evals/runs/${evalId}`);
  const evaluation = await viewEvaluation(user, evalId);
  if (!evaluation) notFound();
  return <EvalScreen key={evaluation.id} initial={evaluation} ago={formatAgo(new Date(evaluation.createdAt))} off={aiReady() ? null : AI_OFF} />;
}
