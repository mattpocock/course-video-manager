import { eq, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import {
  chapters,
  clips,
  commits,
  learningGoals,
  lessons,
  sections,
  videos,
} from "../db/schema.js";
import {
  OffTargetBranchError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";

type Kind =
  "section" | "lesson" | "learning goal" | "video" | "clip" | "chapter";

interface Located {
  readonly kind: Kind;
  readonly lineageId: string;
  readonly versionId: string;
}

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

const ROUTES: ReadonlyArray<{
  readonly kind: Kind;
  readonly id: PgColumn;
  readonly lineageId: PgColumn;
  readonly select: (db: Database, where: SQL) => Promise<Array<Row>>;
}> = [
  {
    kind: "section",
    id: sections.id,
    lineageId: sections.lineageId,
    select: (db, where) =>
      db
        .select({
          id: sections.id,
          lineageId: sections.lineageId,
          versionId: sections.commitId,
        })
        .from(sections)
        .where(where)
        .limit(1),
  },
  {
    kind: "lesson",
    id: lessons.id,
    lineageId: lessons.lineageId,
    select: (db, where) =>
      db
        .select({
          id: lessons.id,
          lineageId: lessons.lineageId,
          versionId: sections.commitId,
        })
        .from(lessons)
        .innerJoin(sections, eq(lessons.sectionId, sections.id))
        .where(where)
        .limit(1),
  },
  {
    kind: "learning goal",
    id: learningGoals.id,
    lineageId: learningGoals.lineageId,
    select: (db, where) =>
      db
        .select({
          id: learningGoals.id,
          lineageId: learningGoals.lineageId,
          versionId: sql<string>`coalesce(${learningGoals.commitId}, ${sections.commitId})`,
        })
        .from(learningGoals)
        .leftJoin(sections, eq(learningGoals.sectionId, sections.id))
        .where(where)
        .limit(1),
  },
  {
    kind: "video",
    id: videos.id,
    lineageId: videos.lineageId,
    select: (db, where) =>
      db
        .select({
          id: videos.id,
          lineageId: videos.lineageId,
          versionId: sections.commitId,
        })
        .from(videos)
        .innerJoin(lessons, eq(videos.lessonId, lessons.id))
        .innerJoin(sections, eq(lessons.sectionId, sections.id))
        .where(where)
        .limit(1),
  },
  ...(
    [
      ["clip", clips],
      ["chapter", chapters],
    ] as const
  ).map(([kind, table]) => ({
    kind,
    id: table.id,
    lineageId: table.lineageId,
    select: (db: Database, where: SQL) =>
      db
        .select({
          id: table.id,
          lineageId: table.lineageId,
          versionId: sections.commitId,
        })
        .from(table)
        .innerJoin(videos, eq(table.videoId, videos.id))
        .innerJoin(lessons, eq(videos.lessonId, lessons.id))
        .innerJoin(sections, eq(lessons.sectionId, sections.id))
        .where(where)
        .limit(1),
  })),
];

interface Row {
  readonly id: string;
  readonly lineageId: string | null;
  readonly versionId: string | null;
}

const learningGoalIn = (versionId: string) =>
  sql`coalesce(${learningGoals.commitId}, ${sections.commitId}) = ${versionId}`;

const locate = Effect.fn("locate")(function* (db: Database, id: string) {
  for (const route of ROUTES) {
    const [row] = yield* tryDb(() => route.select(db, eq(route.id, id)));
    if (row?.lineageId && row.versionId) {
      const found: Located = {
        kind: route.kind,
        lineageId: row.lineageId,
        versionId: row.versionId,
      };
      return found;
    }
  }
  return undefined;
});

const twinIn = Effect.fn("twinIn")(function* (
  db: Database,
  located: Located,
  draftId: string
) {
  const route = ROUTES.find((r) => r.kind === located.kind);
  if (route === undefined) return undefined;
  const owner =
    located.kind === "learning goal"
      ? learningGoalIn(draftId)
      : eq(sections.commitId, draftId);
  const rows = yield* tryDb(() =>
    route.select(
      db,
      sql`${eq(route.lineageId, located.lineageId)} and ${owner}`
    )
  );
  return rows[0]?.id;
});

const courseOf = (db: Database, versionId: string) =>
  tryDb(() =>
    db
      .select({ courseId: commits.repoId, state: commits.commitState })
      .from(commits)
      .where(eq(commits.id, versionId))
      .limit(1)
  ).pipe(Effect.map(([row]) => row));

const stringsIn = (value: unknown, into: Set<string>): Set<string> => {
  if (typeof value === "string") {
    if (value.length > 0 && value.length <= 255) into.add(value);
  } else if (Array.isArray(value)) {
    for (const item of value) stringsIn(item, into);
  } else if (value !== null && typeof value === "object") {
    for (const item of Object.values(value)) stringsIn(item, into);
  }
  return into;
};

const replaced = (
  value: unknown,
  swaps: ReadonlyMap<string, string>
): unknown =>
  typeof value === "string"
    ? (swaps.get(value) ?? value)
    : Array.isArray(value)
      ? value.map((item) => replaced(item, swaps))
      : value !== null && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value).map(([k, v]) => [k, replaced(v, swaps)])
          )
        : value;

export interface Redirected {
  readonly args: ReadonlyArray<unknown>;
  readonly notes: ReadonlyArray<string>;
}

export const redirectToBranch = Effect.fn("redirectToBranch")(function* (
  db: Database,
  args: ReadonlyArray<unknown>,
  refused: OffTargetBranchError
) {
  const swaps = new Map<string, string>();
  const notes: string[] = [];
  for (const id of stringsIn(args, new Set())) {
    const located = yield* locate(db, id);
    if (located === undefined || located.versionId === refused.targetDraftId) {
      continue;
    }
    const version = yield* courseOf(db, located.versionId);
    if (version?.courseId !== refused.courseId) continue;
    const twin = yield* twinIn(db, located, refused.targetDraftId);
    if (twin === undefined) continue;
    swaps.set(id, twin);
    notes.push(
      `note: ${located.kind} ${id} is not on Branch "${refused.branch}"; wrote its Lineage's row there instead, ${twin}`
    );
  }
  if (swaps.size === 0) return undefined;
  const redirected: Redirected = {
    args: args.map((arg) => replaced(arg, swaps)),
    notes,
  };
  return redirected;
});
