import { sql } from "drizzle-orm";
import { asServer } from "./db/client";

/** Makes the profile on the first visit. Auth is shared with other apps, so there is no sign-up trigger. */
export const ensureProfile = (user: { id: string; email: string; name: string }) =>
  asServer((tx) => tx.execute(sql`select traceeval_private.ensure_profile(${user.id}, ${user.email}, ${user.name})`));
