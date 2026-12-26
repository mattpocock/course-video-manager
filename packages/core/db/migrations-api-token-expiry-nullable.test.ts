import { sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_TIMEOUT_MS,
  MIGRATIONS_FOLDER,
  migrateThrough,
  migrateUpTo,
} from "../test-utils/migrate-up-to.js";

const TAG = "0085_api_token_expiry_nullable";
const API_TOKEN = `"course-video-manager_api_token"`;

const RESTORE_SQL_IN_PR_BODY = `
UPDATE ${API_TOKEN} SET expires_at = now() + interval '90 days' WHERE expires_at IS NULL;
ALTER TABLE ${API_TOKEN} ALTER COLUMN expires_at SET NOT NULL;
`;

const insertToken = (id: string, expiresAt: string) =>
  `INSERT INTO ${API_TOKEN} (id, token_hash, name, expires_at) VALUES ('${id}', 'hash-${id}', 'box ${id}', ${expiresAt})`;

describe("Agent Keys may never expire", () => {
  it(
    `${TAG} lets expires_at be NULL, keeps every existing key's expiry, runs twice as a no-op, and is undone by the restore SQL in its PR`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      const tokens = () =>
        rows(`SELECT id, expires_at FROM ${API_TOKEN} ORDER BY id`);
      try {
        await exec(insertToken("cvm_dated", "'2027-03-01T00:00:00Z'"));
        await expect(
          exec(insertToken("cvm_refused", "NULL"))
        ).rejects.toThrow();
        const before = await tokens();

        await migrateThrough(db, TAG);
        expect(await tokens()).toEqual(before);
        await exec(insertToken("cvm_never", "NULL"));

        const statements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of statements) await exec(statement);
        const after = await tokens();
        expect(after).toHaveLength(2);
        expect(after).toContainEqual({ id: "cvm_never", expires_at: null });

        await exec(RESTORE_SQL_IN_PR_BODY);
        const restored = await tokens();
        expect(restored[0]).toEqual(before[0]);
        expect(restored[1]).toMatchObject({ id: "cvm_never" });
        expect(restored[1]?.expires_at).not.toBeNull();
        await expect(exec(insertToken("cvm_again", "NULL"))).rejects.toThrow();
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
