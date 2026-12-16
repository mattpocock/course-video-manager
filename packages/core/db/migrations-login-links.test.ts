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

const TAG = "0076_login_links";
const table = (name: string) => `"course-video-manager_${name}"`;

const RESTORE_SQL_IN_PR_BODY = `
DROP TABLE "course-video-manager_login_link";
`;

const TABLES_AND_COLUMNS = `
  SELECT table_name, column_name, data_type, is_nullable
  FROM information_schema.columns
  WHERE table_schema = 'public'
  ORDER BY table_name, column_name
`;

const LOGIN_LINK_TABLE = `
  SELECT to_regclass('public.${table("login_link")}')::text AS login_link
`;

describe("Login Links", () => {
  it(
    `${TAG} adds the Login Link table, touches nothing else, runs twice as a no-op, and is undone by the restore SQL in its PR`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      try {
        await exec(`
          INSERT INTO ${table("api_token")} (id, token_hash, name, expires_at) VALUES ('cvm_00000001', 'hash-1', 'box one', '2027-01-01T00:00:00Z');
          INSERT INTO ${table("login")} (id, secret_hash, user_id, kind, "where", last_used_at, expires_at)
          VALUES ('0000000000000001', 'h', 'user_matt', 'cli', 'box-a', now(), now() + interval '90 days');
        `);
        const columnsBefore = await rows(TABLES_AND_COLUMNS);
        const everythingBefore = async () => ({
          tokens: await rows(`SELECT * FROM ${table("api_token")}`),
          users: await rows(`SELECT * FROM ${table("user")} ORDER BY id`),
          logins: await rows(`SELECT * FROM ${table("login")}`),
        });
        const before = await everythingBefore();

        await migrateThrough(db, TAG);

        expect(await rows(LOGIN_LINK_TABLE)).toEqual([
          { login_link: table("login_link") },
        ]);
        expect(await everythingBefore()).toEqual(before);

        await exec(`
          INSERT INTO ${table("login_link")} (id, secret_hash, user_id, created_by_user_id, expires_at)
          VALUES ('0000000000000001', 'h', 'user_matt', 'user_matt', now() + interval '15 minutes');
        `);
        const links = () => rows(`SELECT * FROM ${table("login_link")}`);
        const seeded = await links();

        const statements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of statements) await exec(statement);
        expect(await links()).toEqual(seeded);

        await exec(RESTORE_SQL_IN_PR_BODY);
        expect(await rows(TABLES_AND_COLUMNS)).toEqual(columnsBefore);
        expect(await everythingBefore()).toEqual(before);
        expect(await rows(LOGIN_LINK_TABLE)).toEqual([{ login_link: null }]);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );

  it(
    `${TAG} refuses a Login Link for, or made by, a User who does not exist`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      try {
        await migrateThrough(db, TAG);
        const link = (id: string, userId: string, madeBy: string) =>
          exec(
            `INSERT INTO ${table("login_link")} (id, secret_hash, user_id, created_by_user_id, expires_at) VALUES ('${id}', 'h', '${userId}', '${madeBy}', now())`
          );

        await expect(link("a", "nobody", "user_matt")).rejects.toThrow();
        await expect(link("b", "user_matt", "nobody")).rejects.toThrow();
        await link("c", "user_matt", "user_matt");
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
