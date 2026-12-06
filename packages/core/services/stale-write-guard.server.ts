import { sql, type AnyColumn, type SQL } from "drizzle-orm";
import { staleWriteMessage } from "./stale-write-message.js";
import { Effect } from "effect";
import type { Database } from "./drizzle-service.server.js";
import {
  beats,
  chapters,
  clipMockups,
  deliverables,
  lessons,
  pitches,
  sections,
  videos,
} from "../db/schema.js";
import { StaleWriteError, UnknownDBServiceError } from "./db-service-errors.js";

export const REV_TABLES = {
  section: { table: sections, name: "Section" },
  lesson: { table: lessons, name: "Lesson" },
  video: { table: videos, name: "Video" },
  beat: { table: beats, name: "Beat" },
  clipMockup: { table: clipMockups, name: "Clip Mockup" },
  chapter: { table: chapters, name: "Chapter" },
  pitch: { table: pitches, name: "Pitch" },
  deliverable: { table: deliverables, name: "Deliverable" },
} as const;

export type RevNoun = keyof typeof REV_TABLES;

export type ExpectedRev = number | "unchecked";

export const nextRev = (rev: AnyColumn): SQL => sql`${rev} + 1`;

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export const bumpRev = Effect.fn("bumpRev")(function* (
  db: Database,
  noun: RevNoun,
  id: string,
  expected: ExpectedRev
) {
  const { table, name } = REV_TABLES[noun];
  const matchesRev =
    expected === "unchecked" ? sql`` : sql` AND ${table.rev} = ${expected}`;
  const bumped = yield* makeDbCall(() =>
    db.execute<{ rev: number }>(
      sql`UPDATE ${table} SET ${sql.identifier(table.rev.name)} = ${nextRev(table.rev)} WHERE ${table.id} = ${id}${matchesRev} RETURNING ${table.rev}`
    )
  );
  const [row] = bumped.rows;
  if (row) return row.rev;
  if (expected === "unchecked") return null;

  const current = yield* makeDbCall(() =>
    db.execute<{ rev: number }>(
      sql`SELECT ${table.rev} FROM ${table} WHERE ${table.id} = ${id}`
    )
  );
  const [stored] = current.rows;
  if (!stored) return null;
  return yield* new StaleWriteError({
    noun,
    id,
    expectedRev: expected,
    currentRev: stored.rev,
    message: staleWriteMessage(name),
  });
});
