"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { limitServers, limitTools } from "@/lib/agents/limits";
import { requireMember } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import type { FormState } from "@/lib/form";
import { log } from "@/lib/log";
import { connectServer, removeServer, setRisk } from "@/lib/mcp/servers";
import { RISK_LEVELS, type RiskLevel } from "@/lib/mcp/tools";
import { resetWorkbench } from "@/lib/mcp/workbench";
import { plural } from "@/lib/utils";

const refresh = () => revalidatePath("/dashboard", "layout");
const shown = (error: unknown): FormState => {
  if (error instanceof AppError) return { error: error.message };
  log("error", "tools.failed", { error });
  return { error: "Something went wrong on our side. Try again." };
};

export async function connectServerAction(_: FormState, form: FormData): Promise<FormState> {
  const { user } = await requireMember();
  try {
    await limitServers(user, await headers());
    const { added, skipped } = await connectServer(user, String(form.get("url") ?? "").slice(0, 500));
    refresh();
    const left = skipped.length ? ` Left out: ${skipped.map((s) => `${s.name} (${s.reason})`).join(", ")}.` : "";
    return added.length ? { success: `Connected ${plural(added.length, "tool")}, new ones as high risk. Add them to a team to let an agent use them.${left}` } : { error: `None of its tools can be used here.${left}` };
  } catch (error) {
    return shown(error);
  }
}

export async function setRiskAction(toolId: string, risk: RiskLevel): Promise<FormState> {
  const { user } = await requireMember();
  if (!RISK_LEVELS.includes(risk)) return { error: "Choose a risk level from the list." };
  try {
    await setRisk(user, toolId, risk);
  } catch (error) {
    return shown(error);
  }
  refresh();
  return {};
}

export async function removeServerAction(server: string): Promise<void> {
  const { user } = await requireMember();
  await removeServer(user, server);
  refresh();
}

export async function resetShopAction(): Promise<void> {
  const { user } = await requireMember();
  await limitTools(user, await headers());
  await resetWorkbench(user);
  refresh();
}
