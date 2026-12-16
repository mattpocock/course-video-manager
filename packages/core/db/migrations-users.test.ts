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

const TAG = "0071_users";
const table = (name: string) => `"course-video-manager_${name}"`;

const RESTORE_SQL_IN_PR_BODY = `
ALTER TABLE "course-video-manager_api_token" DROP COLUMN "owner_id";
DROP TABLE "course-video-manager_user";
`;

const SEED_TOKENS = `
  INSERT INTO ${table("api_token")} (id, token_hash, name, expires_at, revoked_at, created_at) VALUES
    ('cvm_00000001', 'hash-1', 'box one', '2027-01-01T00:00:00Z', NULL, '2026-12-01T00:00:00Z'),
    ('cvm_00000002', 'hash-2', 'box two', '2027-02-01T00:00:00Z', '2026-12-10T00:00:00Z', '2026-12-02T00:00:00Z');
`;

describe("Users", () => {
  it(
    `${TAG} makes Matt an Admin Person, gives every API Token to matt/legacy, which Matt owns, runs twice as a no-op, and is undone by the restore SQL in its PR`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      const rows = async (query: string) => (await exec(query)).rows;
      try {
        await exec(SEED_TOKENS);
        const before = await rows(
          `SELECT * FROM ${table("api_token")} ORDER BY id`
        );

        await migrateThrough(db, TAG);

        const users = async () =>
          rows(
            `SELECT id, name, kind, owner_id, is_admin, deactivated_at FROM ${table("user")} ORDER BY name`
          );
        const owners = async () =>
          rows(
            `SELECT t.id, u.name AS owner FROM ${table("api_token")} t JOIN ${table("user")} u ON u.id = t.owner_id ORDER BY t.id`
          );
        const expectedUsers = [
          {
            id: "user_matt",
            name: "matt",
            kind: "person",
            owner_id: null,
            is_admin: true,
            deactivated_at: null,
          },
          {
            id: "user_matt_legacy",
            name: "matt/legacy",
            kind: "agent",
            owner_id: "user_matt",
            is_admin: false,
            deactivated_at: null,
          },
        ];
        const expectedOwners = [
          { id: "cvm_00000001", owner: "matt/legacy" },
          { id: "cvm_00000002", owner: "matt/legacy" },
        ];
        expect(await users()).toEqual(expectedUsers);
        expect(await owners()).toEqual(expectedOwners);

        await exec(
          `INSERT INTO ${table("api_token")} (id, token_hash, name, expires_at) VALUES ('cvm_00000003', 'hash-3', 'old writer', '2027-03-01T00:00:00Z')`
        );
        expect(
          await rows(
            `SELECT owner_id FROM ${table("api_token")} WHERE id = 'cvm_00000003'`
          )
        ).toEqual([{ owner_id: "user_matt_legacy" }]);
        await exec(
          `DELETE FROM ${table("api_token")} WHERE id = 'cvm_00000003'`
        );

        const statements = readFileSync(
          join(MIGRATIONS_FOLDER, `${TAG}.sql`),
          "utf-8"
        ).split("--> statement-breakpoint");
        for (const statement of statements) await exec(statement);
        expect(await users()).toEqual(expectedUsers);
        expect(await owners()).toEqual(expectedOwners);

        await exec(RESTORE_SQL_IN_PR_BODY);
        expect(
          await rows(`SELECT * FROM ${table("api_token")} ORDER BY id`)
        ).toEqual(before);
        expect(
          await rows(
            `SELECT to_regclass('public.${table("user")}') AS user_table`
          )
        ).toEqual([{ user_table: null }]);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );

  it(
    `${TAG} refuses an Agent with no owner, a Person with one, and an Agent who is an Admin`,
    async () => {
      const { close, db } = await migrateUpTo(TAG);
      const exec = (query: string) => db.execute(sql.raw(query));
      try {
        await migrateThrough(db, TAG);
        const insert = (values: string) =>
          exec(
            `INSERT INTO ${table("user")} (id, name, display_name, kind, owner_id, is_admin) VALUES ${values}`
          );

        await expect(
          insert(`('a', 'orphan', 'Orphan', 'agent', NULL, false)`)
        ).rejects.toThrow();
        await expect(
          insert(`('b', 'owned', 'Owned', 'person', 'user_matt', false)`)
        ).rejects.toThrow();
        await expect(
          insert(`('c', 'matt/admin', 'Admin', 'agent', 'user_matt', true)`)
        ).rejects.toThrow();
        await expect(
          insert(`('d', 'robot', 'Robot', 'robot', NULL, false)`)
        ).rejects.toThrow();

        await insert(`('e', 'someone', 'Someone', 'person', NULL, false)`);
        await insert(`('f', 'someone/helper', 'Helper', 'agent', 'e', false)`);
      } finally {
        await close();
      }
    },
    MIGRATION_TIMEOUT_MS
  );
});
