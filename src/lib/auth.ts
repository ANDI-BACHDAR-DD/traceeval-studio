import "server-only";
import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { cache } from "react";
import { asUser } from "./db/client";
import { profiles } from "./db/schema";
import { ensureProfile } from "./profile";
import { supabaseForUser } from "./supabase/server";

export type User = {
  id: string; email: string; name: string; isDemo: boolean;
  /** Set for the shared demo account only: which of its visitors this is. */
  session: string | null;
};

/** Checks the token's signature. Reading the session cookie alone would trust whatever the browser sent. */
export const currentUser = cache(async (): Promise<User | null> => {
  const { data } = await (await supabaseForUser()).auth.getClaims();
  if (!data) return null;
  const { sub, session_id: session, email, user_metadata: meta, app_metadata: app } = data.claims as { sub: string; session_id?: string; email?: string; user_metadata?: Record<string, unknown>; app_metadata?: Record<string, unknown> };
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const isDemo = app?.demo === true && app?.app === "traceeval";
  return { id: sub, email: email ?? "", name: text(meta?.full_name) || text(meta?.name), isDemo, session: isDemo ? (session ?? "shared") : null };
});

/** The signed-in user with their profile. Every dashboard page and action starts here. */
export const requireMember = cache(async (next = "/dashboard") => {
  const user = await currentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  // Named columns: the member role may not read all of them.
  const load = () => asUser(user, async (tx) => (await tx.select({ fullName: profiles.fullName, workspaceName: profiles.workspaceName }).from(profiles).where(eq(profiles.id, user.id)))[0]);
  let profile = await load();
  if (!profile) {
    await ensureProfile(user);
    profile = await load();
  }
  if (!profile) redirect("/login?error=account");
  return { user, profile };
});
