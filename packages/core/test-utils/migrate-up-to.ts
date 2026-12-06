import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Schema } from "effect";
import { createBlankDb } from "./test-db.js";

export const MIGRATIONS_FOLDER = join(import.meta.dirname, "../db/migrations");

export const MIGRATION_TIMEOUT_MS = 60_000;

const Journal = Schema.Struct({
  entries: Schema.Array(Schema.Struct({ tag: Schema.String })),
});

const migrationsFolderEndingAt = (tag: string, inclusive: boolean) => {
  const folder = mkdtempSync(join(tmpdir(), "cvm-migrations-"));
  cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
  const journalPath = join(folder, "meta/_journal.json");
  const journal = Schema.decodeUnknownSync(Journal, {
    onExcessProperty: "preserve",
  })(JSON.parse(readFileSync(journalPath, "utf-8")));
  const cut = journal.entries.findIndex((entry) => entry.tag === tag);
  writeFileSync(
    journalPath,
    JSON.stringify({
      ...journal,
      entries: journal.entries.slice(0, inclusive ? cut + 1 : cut),
    })
  );
  return folder;
};

export async function migrateUpTo(
  tag: string
): ReturnType<typeof createBlankDb> {
  const before = migrationsFolderEndingAt(tag, false);
  const testDb = await createBlankDb();
  await migrate(testDb.db, { migrationsFolder: before });
  rmSync(before, { recursive: true, force: true });
  return testDb;
}

export async function migrateThrough(
  db: Awaited<ReturnType<typeof createBlankDb>>["db"],
  tag: string
): Promise<void> {
  const through = migrationsFolderEndingAt(tag, true);
  await migrate(db, { migrationsFolder: through });
  rmSync(through, { recursive: true, force: true });
}
