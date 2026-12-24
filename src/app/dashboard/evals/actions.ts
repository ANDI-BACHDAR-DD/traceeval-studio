"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireMember } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { deleteEvaluation } from "@/lib/evals/run";
import { copySuite, createSuite, deleteSuite, saveSuite, suiteInput, type SuiteInput } from "@/lib/evals/suites";
import { fieldErrors, type FormState } from "@/lib/form";
import { log } from "@/lib/log";
import { cleanJson } from "@/lib/utils";

const refresh = () => revalidatePath("/dashboard", "layout");
const shown = (error: unknown): FormState => {
  if (error instanceof AppError) return { error: error.message };
  log("error", "suite.failed", { error });
  return { error: "Something went wrong on our side. Your changes are still in the form, so try again." };
};

export async function saveSuiteAction(id: string | null, input: SuiteInput): Promise<FormState> {
  const { user } = await requireMember();
  const parsed = suiteInput.safeParse(input);
  if (!parsed.success) return { fields: fieldErrors(parsed.error), error: "Some fields need another look." };
  let saved = id;
  try {
    const suite = cleanJson(parsed.data);
    if (id) await saveSuite(user, id, suite);
    else saved = await createSuite(user, suite);
  } catch (error) {
    return shown(error);
  }
  refresh();
  redirect(`/dashboard/evals/${saved}`);
}

export async function copySuiteAction(id: string): Promise<void> {
  const { user } = await requireMember();
  const copy = await copySuite(user, id);
  refresh();
  redirect(`/dashboard/evals/${copy}/edit`);
}

export async function deleteSuiteAction(id: string): Promise<FormState> {
  const { user } = await requireMember();
  try {
    await deleteSuite(user, id);
  } catch (error) {
    return shown(error);
  }
  refresh();
  redirect("/dashboard/evals");
}

export async function deleteEvaluationAction(id: string, suiteId: string): Promise<FormState> {
  const { user } = await requireMember();
  try {
    await deleteEvaluation(user, id);
  } catch (error) {
    return shown(error);
  }
  refresh();
  redirect(`/dashboard/evals/${suiteId}`);
}
