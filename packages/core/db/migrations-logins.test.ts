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

const TAG = "0075_logins";
const table = (name: string) => `"course-video-manager_${name}"`;

const RESTORE_SQL_IN_PR_BODY = `
DROP TABLE "course-video-manager_login_request";
DROP TABLE "course-video-manager_login";
`;

const TABLES_AND_COLUMNS = `
  SELECT table_name, column_name, data_type, is_nullable
  FROM information_schema.columns
  WHERE table_schema = 'public'
  ORDER BY table_name, column_name
`;

const LOGIN_TABLES = `
  SELECT to_regclass('public.${table("login")}')::text AS login,
         to_regclass('public.${table("login_request")}')::text AS login_request
`;

describe("Logins", () => {
  it(
    `${TAG} adds the Login and Login Request tables, touches nothing else, runs twice as a no-op, and is undone by the restore SQL in its PR`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      try {
        await exec(
          `INSERT INTO ${table("api_token")} (id, token_hash, name, expires_at) VALUES ('cvm_00000001', 'hash-1', 'box one', '2027-01-01T00:00:00Z')`
        );
        const columnsBefore = await rows(TABLES_AND_COLUMNS);
        const tokensBefore = await rows(`SELECT * FROM ${table("api_token")}`);
        const usersBefore = await rows(
          `SELECT * FROM ${table("user")} ORDER BY id`
        );

        await migrateThrough(db, TAG);

        expect(await rows(LOGIN_TABLES)).toEqual([
          {
            login: table("login"),
            login_request: table("login_request"),
          },
        ]);
        expect(await rows(`SELECT * FROM ${table("api_token")}`)).toEqual(
          tokensBefore
        );
        expect(
          await rows(`SELECT * FROM ${table("user")} ORDER BY id`)
        ).toEqual(usersBefore);

        await exec(`
          INSERT INTO ${table("login")} (id, secret_hash, user_id, kind, "where", last_used_at, expires_at)
          VALUES ('0000000000000001', 'h', 'user_matt', 'cli', 'box-a', now(), now() + interval '90 days');
          INSERT INTO ${table("login_request")} (request_hash, user_code, host, expires_at, approved_by_user_id, approved_with_login_id, approved_at)
          VALUES ('r', 'BCDF-GHJK', 'box-b', now() + interval '10 minutes', 'user_matt', '0000000000000001', now());
        `);
        const loginsAfter = async () => ({
          logins: await rows(`SELECT * FROM ${table("login")}`),
          requests: await rows(`SELECT * FROM ${table("login_request")}`),
        });
        const seeded = await loginsAfter();

        const statements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of statements) await exec(statement);
        expect(await loginsAfter()).toEqual(seeded);

        await exec(RESTORE_SQL_IN_PR_BODY);
        expect(await rows(TABLES_AND_COLUMNS)).toEqual(columnsBefore);
        expect(await rows(`SELECT * FROM ${table("api_token")}`)).toEqual(
          tokensBefore
        );
        expect(await rows(LOGIN_TABLES)).toEqual([
          { login: null, login_request: null },
        ]);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );

  it(
    `${TAG} refuses an unknown kind, an end with no reason, a half-recorded approval and a taken user code`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      try {
        await migrateThrough(db, TAG);
        const login = (values: string) =>
          exec(
            `INSERT INTO ${table("login")} (id, secret_hash, user_id, kind, "where", last_used_at, expires_at, ended_at, end_reason) VALUES ${values}`
          );
        const request = (values: string) =>
          exec(
            `INSERT INTO ${table("login_request")} (request_hash, user_code, host, expires_at, approved_by_user_id, approved_at) VALUES ${values}`
          );

        await expect(
          login(
            `('a', 'h', 'user_matt', 'phone', 'x', now(), now(), NULL, NULL)`
          )
        ).rejects.toThrow();
        await expect(
          login(
            `('b', 'h', 'user_matt', 'cli', 'x', now(), now(), now(), NULL)`
          )
        ).rejects.toThrow();
        await expect(
          login(
            `('c', 'h', 'user_matt', 'cli', 'x', now(), now(), now(), 'bored')`
          )
        ).rejects.toThrow();
        await expect(
          login(`('d', 'h', 'nobody', 'cli', 'x', now(), now(), NULL, NULL)`)
        ).rejects.toThrow();
        await login(
          `('e', 'h', 'user_matt', 'desktop', 'x', now(), now(), now(), 'logout')`
        );

        await expect(
          request(`('r1', 'BCDF-GHJK', 'x', now(), 'user_matt', NULL)`)
        ).rejects.toThrow();
        await request(`('r2', 'BCDF-GHJK', 'x', now(), NULL, NULL)`);
        await expect(
          request(`('r3', 'BCDF-GHJK', 'x', now(), NULL, NULL)`)
        ).rejects.toThrow();
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
