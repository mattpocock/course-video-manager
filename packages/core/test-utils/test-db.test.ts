import { sql } from "drizzle-orm";
import type pg from "pg";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, truncateAllTables, type TestDb } from "./test-db.js";
import { makeTestPool, testDrizzle } from "./test-postgres.js";

let testDb: TestDb;
let url: string;
let tablesInResetOrder: string[];

beforeAll(async () => {
  ({ testDb, url } = await createTestDb());
  const { rows } = await testDb.execute<{ tablename: string }>(
    sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`
  );
  tablesInResetOrder = rows.map(
    (r) => `"${r.tablename.replaceAll('"', '""')}"`
  );
});

const poolsBesideTheFiles: pg.Pool[] = [];
afterEach(async () => {
  for (const pool of poolsBesideTheFiles.splice(0)) await pool.end();
});

const otherSession = async (options?: string) => {
  const pool = makeTestPool(
    options
      ? `${url}${url.includes("?") ? "&" : "?"}options=${encodeURIComponent(options)}`
      : url,
    1
  );
  poolsBesideTheFiles.push(pool);
  return pool.connect();
};

const someoneWaitsForALock = async (session: pg.PoolClient) => {
  await expect
    .poll(async () => {
      const { rows } = await session.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`
      );
      return rows[0]?.n ?? 0;
    })
    .toBeGreaterThan(0);
};

describe("truncateAllTables", () => {
  it("survives a deadlock with a query still reading from an earlier test", async () => {
    const reader = await otherSession("-c deadlock_timeout=10s");
    const watcher = await otherSession();
    await reader.query("BEGIN");
    await reader.query(`SELECT FROM ${tablesInResetOrder.at(-1)} LIMIT 0`);

    const reset = truncateAllTables(testDb);
    await someoneWaitsForALock(watcher);
    await reader.query(`SELECT FROM ${tablesInResetOrder[0]} LIMIT 0`);
    await reader.query("COMMIT");
    reader.release();
    watcher.release();

    await expect(reset).resolves.toBeUndefined();
  }, 15_000);

  it("names the Postgres error when the reset fails", async () => {
    const holder = await otherSession();
    await holder.query("BEGIN");
    await holder.query(`SELECT FROM ${tablesInResetOrder[0]} LIMIT 0`);
    const pool = makeTestPool(
      `${url}?options=${encodeURIComponent("-c lock_timeout=100")}`,
      1
    );
    poolsBesideTheFiles.push(pool);
    const impatient = testDrizzle(pool);
    try {
      await expect(truncateAllTables(impatient)).rejects.toThrow(
        /canceling statement due to lock timeout \(55P03\)/
      );
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
  });
});
