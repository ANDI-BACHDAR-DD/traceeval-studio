import { sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "@/lib/env";
import * as schema from "./schema";

type Database = PostgresJsDatabase<typeof schema> & { $client: postgres.Sql };
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const globalForDb = globalThis as unknown as { traceevalDb?: Database };

function connect(): Database {
  // prepare: false because Supabase's transaction pooler hands each transaction a different connection.
  const client = postgres(env().DATABASE_URL, { prepare: false, max: 5, idle_timeout: 20, connect_timeout: 10 });
  return drizzle(client, { schema });
}

export const db = () => (globalForDb.traceevalDb ??= connect());

/** Sign-in, the demo and shared reports, where the server acts for itself. Callers scope the rows themselves. */
export const asServer = <T>(work: (tx: Tx) => Promise<T>) => db().transaction(work);

/** Who is asking. The session is set only for the shared demo account, where it keeps visitors out of each other's workspaces. */
export type Actor = string | { id: string; session?: string | null };
export const idOf = (actor: Actor) => (typeof actor === "string" ? actor : actor.id);
export const sessionOf = (actor: Actor) => (typeof actor === "string" ? null : (actor.session ?? null));

/**
 * Work on behalf of a signed-in user. The transaction drops to a role whose rows are filtered by row-level security, so a
 * query that forgets its owner filter still returns only that person's rows.
 * All settings are local to the transaction, which makes them safe on a shared pool.
 */
export const asUser = <T>(actor: Actor, work: (tx: Tx) => Promise<T>) =>
  db().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${idOf(actor)}, true), set_config('app.session_key', ${sessionOf(actor) ?? ""}, true)`);
    await tx.execute(sql`set local role traceeval_member`);
    return work(tx);
  });
