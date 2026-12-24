"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { limitServers } from "@/lib/agents/limits";
import { requireMember } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { createKey, revokeKey } from "@/lib/keys";
import { log } from "@/lib/log";
import { cleanText } from "@/lib/utils";

export type KeyState = { error?: string; /** The new key. Shown now, and never again. */ key?: string };

export async function createKeyAction(_: KeyState, form: FormData): Promise<KeyState> {
  const { user } = await requireMember();
  const name = cleanText(String(form.get("name") ?? ""), 60);
  if (name.length < 2) return { error: "Name the key after the program that will use it." };
  try {
    await limitServers(user, await headers());
    const key = await createKey(user, name);
    revalidatePath("/dashboard/api");
    return { key };
  } catch (error) {
    if (error instanceof AppError) return { error: error.message };
    log("error", "key.failed", { error });
    return { error: "Something went wrong on our side. Try again." };
  }
}

export async function revokeKeyAction(id: string): Promise<void> {
  const { user } = await requireMember();
  await revokeKey(user, id);
  revalidatePath("/dashboard/api");
}
