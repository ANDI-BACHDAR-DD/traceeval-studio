"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { asServer } from "@/lib/db/client";
import { addStarterTeams } from "@/lib/demo/seed";

/** Gives a new account the three teams and a shop. The demo account has its own samples and never needs this. */
export async function startWithSamples(): Promise<void> {
  const { user } = await requireMember();
  if (user.isDemo) return;
  await asServer((tx) => addStarterTeams(tx, user.id));
  revalidatePath("/dashboard", "layout");
}
