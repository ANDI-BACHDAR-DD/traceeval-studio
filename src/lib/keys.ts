import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { asServer, asUser, idOf, sessionOf, type Actor } from "./db/client";
import { apiKeys, profiles } from "./db/schema";
import { AppError } from "./errors";
import { isId } from "./workspace";

const PREFIX = "te_live_";
/** A plain hash is enough: the key is 256 random bits, so there is nothing to guess. Slow hashes are for passwords. */
const hashOf = (key: string) => createHash("sha256").update(key).digest("hex");

/** Makes a key and returns it. This is the only moment it can be read. */
export async function createKey(actor: Actor, name: string): Promise<string> {
  const key = PREFIX + randomBytes(32).toString("base64url");
  await asUser(actor, async (tx) => {
    const active = await tx.select({ id: apiKeys.id }).from(apiKeys).where(isNull(apiKeys.revokedAt));
    if (active.length >= 10) throw new AppError(409, "TOO_MANY_KEYS", "There is room for 10 keys. Revoke one first.");
    await tx.execute(sql`insert into traceeval.api_keys (id, owner_id, session_key, name, key_prefix, key_hash) values (${randomUUID()}, ${idOf(actor)}, ${sessionOf(actor)}, ${name}, ${key.slice(0, PREFIX.length + 5)}, ${hashOf(key)})`);
  });
  return key;
}

/** For good. Runs that were started with it stay. */
export async function revokeKey(actor: Actor, id: string) {
  if (isId(id)) await asUser(actor, (tx) => tx.update(apiKeys).set({ revokedAt: sql`now()` }).where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt))));
}

export type Caller = { keyId: string; actor: { id: string; session: string | null }; isDemo: boolean };

/** Whose key this is. Looked up by its hash, so the key itself is never compared, stored or logged. */
export async function authenticate(request: Request): Promise<Caller> {
  const key = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const refuse = () => new AppError(401, "UNAUTHORIZED", "Send a valid API key: Authorization: Bearer te_live_…", { headers: { "WWW-Authenticate": 'Bearer realm="traceeval"' } });
  if (!key?.startsWith(PREFIX) || key.length > 100) throw refuse();
  const [found] = await asServer((tx) => tx.update(apiKeys).set({ lastUsedAt: sql`now()` }).from(profiles)
    .where(and(eq(apiKeys.keyHash, hashOf(key)), isNull(apiKeys.revokedAt), eq(profiles.id, apiKeys.ownerId))).returning({ id: apiKeys.id, ownerId: apiKeys.ownerId, session: apiKeys.sessionKey }));
  if (!found) throw refuse();
  // Only visitors of the shared demo account have a session on what they make.
  return { keyId: found.id, actor: { id: found.ownerId, session: found.session }, isDemo: found.session !== null };
}
