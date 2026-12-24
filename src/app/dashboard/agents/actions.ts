"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { copyTeam, deleteTeam, saveTeam, teamInput } from "@/lib/agents/team";
import { requireMember } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { fieldErrors, type FormState } from "@/lib/form";
import { log } from "@/lib/log";

const shown = (error: unknown): FormState => {
  if (error instanceof AppError) return { error: error.message };
  log("error", "team.failed", { error });
  return { error: "Something went wrong on our side. Your changes are still in the form, so try again." };
};

export async function copyTeamAction(id: string): Promise<void> {
  const { user } = await requireMember();
  const copy = await copyTeam(user, id);
  redirect(`/dashboard/agents/${copy}/edit`);
}

export async function saveTeamAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { user } = await requireMember();
  const parsed = teamInput.safeParse({ plannerPrompt: "", verifierPrompt: "", ...Object.fromEntries(form), enabledTools: form.getAll("enabledTools") });
  if (!parsed.success) return { fields: fieldErrors(parsed.error), error: "Some fields need another look." };
  try {
    await saveTeam(user, id, parsed.data);
  } catch (error) {
    return shown(error);
  }
  revalidatePath("/dashboard", "layout");
  redirect(`/dashboard/agents/${id}`);
}

export async function deleteTeamAction(id: string): Promise<FormState> {
  const { user } = await requireMember();
  try {
    await deleteTeam(user, id);
  } catch (error) {
    return shown(error);
  }
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/agents");
}
