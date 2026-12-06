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

export async function migrateUpTo(
  tag: string
): ReturnType<typeof createBlankDb> {
  const before = mkdtempSync(join(tmpdir(), "cvm-migrations-"));
  cpSync(MIGRATIONS_FOLDER, before, { recursive: true });
  const journalPath = join(before, "meta/_journal.json");
  const journal = Schema.decodeUnknownSync(Journal, {
    onExcessProperty: "preserve",
  })(JSON.parse(readFileSync(journalPath, "utf-8")));
  const cut = journal.entries.findIndex((entry) => entry.tag === tag);
  writeFileSync(
    journalPath,
    JSON.stringify({ ...journal, entries: journal.entries.slice(0, cut) })
  );
  const testDb = await createBlankDb();
  await migrate(testDb.db, { migrationsFolder: before });
  rmSync(before, { recursive: true, force: true });
  return testDb;
}
