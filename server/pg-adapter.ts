import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";

export type QueryResult<T = any> = { rows: T[]; rowCount?: number | null };

export interface DbClient {
  kind: "pglite" | "postgres";
  query<T = any>(sql: string, params?: any[]): Promise<QueryResult<T>>;
  exec(sql: string): Promise<any>;
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/**
 * Wraps either embedded PGlite (local zero-config/test mode) or a remote
 * PostgreSQL pool (Supabase/Neon free tier when DATABASE_URL is configured).
 */
export async function createDbClient(dataDir: string): Promise<DbClient> {
  const conn = (process.env.DATABASE_URL || "").trim();
  if (!conn) {
    const pgLite = new PGlite(dataDir);
    const wrap = (runner: {
      query: (sql: string, params?: any[]) => Promise<any>;
      exec: (sql: string) => Promise<any>;
    }): DbClient => ({
      kind: "pglite",
      query: <T = any>(sql: string, params?: any[]) =>
        runner.query(sql, params) as Promise<QueryResult<T>>,
      exec: (sql: string) => runner.exec(sql),
      transaction: async <T>(fn: (tx: DbClient) => Promise<T>) =>
        pgLite.transaction(async (tx) => fn(wrap(tx as any))),
      close: async () => pgLite.close(),
    });
    return wrap(pgLite);
  }

  const isLocal = /localhost|127\.0\.0\.1/.test(conn);
  const rejectUnauthorized = process.env.PG_SSL_REJECT_UNAUTHORIZED === "true";
  const pool = new Pool({
    connectionString: conn,
    max: 10,
    idleTimeoutMillis: 20000,
    keepAlive: true,
    ssl: isLocal ? undefined : { rejectUnauthorized },
  });
  pool.on("error", (err) => {
    console.warn("[PG-POOL]", err?.message || "idle client reset");
  });

  return {
    kind: "postgres",
    query: async <T = any>(sql: string, params?: any[]) => {
      const r = await pool.query(sql, params);
      return { rows: r.rows as T[], rowCount: r.rowCount };
    },
    exec: async (sql: string) => {
      await pool.query(sql);
    },
    transaction: async <T>(fn: (tx: DbClient) => Promise<T>) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const txClient: DbClient = {
          kind: "postgres",
          query: async <U = any>(sql: string, params?: any[]) => {
            const r = await client.query(sql, params);
            return { rows: r.rows as U[], rowCount: r.rowCount };
          },
          exec: async (sql: string) => {
            await client.query(sql);
          },
          transaction: async <U>(nested: (t: DbClient) => Promise<U>) =>
            nested(txClient),
          close: async () => {},
        };
        const out = await fn(txClient);
        await client.query("COMMIT");
        return out;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: async () => {
      await pool.end();
    },
  };
}
