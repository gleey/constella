import { Client } from "pg";

export const SYNC_LOCKS = {
  CATALOG: 91827301,
  LORE: 91827302,
} as const;

export interface SyncLockHandle {
  acquired: boolean;
  release: () => Promise<void>;
}

/**
 * Acquire a session-scoped PostgreSQL advisory lock so in-app BackgroundSync
 * and CLI sync scripts never run overlapping catalog or lore jobs at once.
 * Because Prisma uses a pooled connection, this opens a dedicated pg.Client
 * whose session holds the lock until released or process exit.
 */
export async function acquireSyncLock(lockId: number): Promise<SyncLockHandle> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return { acquired: true, release: async () => {} };
  }

  const client = new Client({ connectionString });
  try {
    await client.connect();
    const res = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock($1) AS locked",
      [lockId],
    );
    const locked = Boolean(res.rows[0]?.locked);
    if (!locked) {
      await client.end().catch(() => {});
      return { acquired: false, release: async () => {} };
    }

    let released = false;
    return {
      acquired: true,
      release: async () => {
        if (released) return;
        released = true;
        try {
          await client.query("SELECT pg_advisory_unlock($1)", [lockId]);
        } catch {
          // Connection may already be closed during shutdown; Postgres auto-releases session locks.
        } finally {
          await client.end().catch(() => {});
        }
      },
    };
  } catch (err) {
    await client.end().catch(() => {});
    console.warn(`[SyncLock] Could not acquire advisory lock ${lockId}:`, err instanceof Error ? err.message : err);
    return { acquired: true, release: async () => {} };
  }
}

/**
 * Check whether a session-scoped PostgreSQL advisory lock (single bigint key)
 * is currently held by any session. Uses a dedicated client and never acquires
 * the lock itself. Fails closed (returns true) on DB errors so automatic sync
 * defers rather than colliding with an active job.
 */
export async function isSyncLockHeld(lockId: number): Promise<boolean> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return true;

  const client = new Client({ connectionString });
  try {
    await client.connect();
    const res = await client.query<{ held: boolean }>(
      `SELECT EXISTS (
         SELECT 1
         FROM pg_locks
         WHERE locktype = 'advisory'
           AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
           AND objsubid = 1
           AND classid::bigint = ($1::bigint >> 32)
           AND objid::bigint = ($1::bigint & 4294967295)
           AND granted
       ) AS held`,
      [lockId],
    );
    return Boolean(res.rows[0]?.held);
  } catch (err) {
    console.warn(`[SyncLock] Could not inspect advisory lock ${lockId}:`, err instanceof Error ? err.message : err);
    return true;
  } finally {
    await client.end().catch(() => {});
  }
}
