import { and, desc, eq, gte, lte, or } from "drizzle-orm";
import { Context, Effect, Option } from "effect";
import {
  branches,
  chapters,
  clipMockups,
  clips,
  clipWebLinks,
  commits,
  courseMembers,
  learningGoals,
  lessons,
  overlays,
  postingQueueEntries,
  sections,
  videos,
} from "../db/schema.js";
import { users } from "../db/schema-user.js";
import {
  edits,
  MAIN_BRANCH,
  type EditAction,
  type EditEntityKind,
} from "../db/schema-edit.js";
import { toDate } from "../features/time/clock.js";
import { ActingUser } from "./acting-user.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import { DrizzleService, type Database } from "./drizzle-service.server.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export interface EditTarget {
  readonly kind: EditEntityKind;
  readonly id: string;
}

export interface RecordEditInput extends EditTarget {
  readonly action: EditAction;
  readonly commitId?: string | null;
}

interface Resolved {
  readonly lineage: string;
  readonly courseId: string | null;
  readonly branch: string;
}

interface Place {
  readonly courseId: string | null;
  readonly branch: string;
}

const NOWHERE: Place = { courseId: null, branch: MAIN_BRANCH };

const createCourseWalk = (db: Database) => {
  const first = <A>(query: Promise<A[]>) =>
    tryDb(() => query).pipe(Effect.map((rows) => rows[0]));
  const ofVersion = (
    versionId: string | null | undefined
  ): Effect.Effect<Place, UnknownDBServiceError> =>
    versionId
      ? first(
          db
            .select({ courseId: commits.repoId, branch: branches.name })
            .from(commits)
            .leftJoin(branches, eq(branches.id, commits.branchId))
            .where(eq(commits.id, versionId))
        ).pipe(
          Effect.map((row): Place =>
            row === undefined
              ? NOWHERE
              : { courseId: row.courseId, branch: row.branch ?? MAIN_BRANCH }
          )
        )
      : Effect.succeed(NOWHERE);
  const ofSection = (sectionId: string | null | undefined) =>
    sectionId
      ? first(
          db
            .select({ commitId: sections.commitId })
            .from(sections)
            .where(eq(sections.id, sectionId))
        ).pipe(Effect.flatMap((row) => ofVersion(row?.commitId)))
      : Effect.succeed(NOWHERE);
  const ofLesson = (lessonId: string | null | undefined) =>
    lessonId
      ? first(
          db
            .select({ sectionId: lessons.sectionId })
            .from(lessons)
            .where(eq(lessons.id, lessonId))
        ).pipe(Effect.flatMap((row) => ofSection(row?.sectionId)))
      : Effect.succeed(NOWHERE);
  const ofVideo = (videoId: string | null | undefined) =>
    videoId
      ? first(
          db
            .select({ lessonId: videos.lessonId })
            .from(videos)
            .where(eq(videos.id, videoId))
        ).pipe(Effect.flatMap((row) => ofLesson(row?.lessonId)))
      : Effect.succeed(NOWHERE);
  const ofClip = (clipId: string | null | undefined) =>
    clipId
      ? first(
          db
            .select({ videoId: clips.videoId })
            .from(clips)
            .where(eq(clips.id, clipId))
        ).pipe(Effect.flatMap((row) => ofVideo(row?.videoId)))
      : Effect.succeed(NOWHERE);
  return { first, ofVersion, ofSection, ofLesson, ofVideo, ofClip };
};

const resolveTarget = (
  db: Database,
  { kind, id }: EditTarget
): Effect.Effect<Resolved | undefined, UnknownDBServiceError> => {
  const walk = createCourseWalk(db);
  const resolved = <A>(
    query: Promise<A[]>,
    lineageOf: (row: A) => string,
    placeOf: (row: A) => Effect.Effect<Place, UnknownDBServiceError>
  ) =>
    walk.first(query).pipe(
      Effect.flatMap((row) =>
        row === undefined
          ? Effect.succeed(undefined)
          : placeOf(row).pipe(
              Effect.map((place): Resolved => ({
                lineage: lineageOf(row),
                ...place,
              }))
            )
      )
    );
  switch (kind) {
    case "section":
      return resolved(
        db.select().from(sections).where(eq(sections.id, id)),
        (row) => row.lineageId,
        (row) => walk.ofVersion(row.commitId)
      );
    case "lesson":
      return resolved(
        db.select().from(lessons).where(eq(lessons.id, id)),
        (row) => row.lineageId,
        (row) => walk.ofSection(row.sectionId)
      );
    case "learning-goal":
      return resolved(
        db.select().from(learningGoals).where(eq(learningGoals.id, id)),
        (row) => row.lineageId,
        (row) =>
          row.commitId
            ? walk.ofVersion(row.commitId)
            : walk.ofSection(row.sectionId)
      );
    case "video":
      return resolved(
        db.select().from(videos).where(eq(videos.id, id)),
        (row) => row.lineageId,
        (row) => walk.ofLesson(row.lessonId)
      );
    case "clip":
      return resolved(
        db.select().from(clips).where(eq(clips.id, id)),
        (row) => row.lineageId,
        (row) => walk.ofVideo(row.videoId)
      );
    case "chapter":
      return resolved(
        db.select().from(chapters).where(eq(chapters.id, id)),
        (row) => row.lineageId,
        (row) => walk.ofVideo(row.videoId)
      );
    case "clip-mockup":
      return resolved(
        db.select().from(clipMockups).where(eq(clipMockups.id, id)),
        (row) => row.lineageId,
        (row) => walk.ofVideo(row.videoId)
      );
    case "overlay":
      return resolved(
        db.select().from(overlays).where(eq(overlays.id, id)),
        (row) => row.id,
        (row) => walk.ofClip(row.clipId)
      );
    case "clip-web-link":
      return resolved(
        db.select().from(clipWebLinks).where(eq(clipWebLinks.id, id)),
        (row) => row.id,
        (row) => walk.ofClip(row.clipId)
      );
    case "posting-queue-entry":
      return resolved(
        db
          .select()
          .from(postingQueueEntries)
          .where(eq(postingQueueEntries.id, id)),
        (row) => row.id,
        (row) => walk.ofVideo(row.videoId)
      );
    case "commit":
      return resolved(
        db.select().from(commits).where(eq(commits.id, id)),
        (row) => row.id,
        (row) => walk.ofVersion(row.id)
      );
    case "course-member":
      return resolved(
        db.select().from(courseMembers).where(eq(courseMembers.id, id)),
        (row) => row.userId,
        (row) => Effect.succeed({ courseId: row.courseId, branch: MAIN_BRANCH })
      );
  }
};

export const courseOfEntity = (
  db: Database,
  target: EditTarget
): Effect.Effect<string | null | undefined, UnknownDBServiceError> =>
  resolveTarget(db, target).pipe(Effect.map((resolved) => resolved?.courseId));

class EditRecordedByComposite extends Context.Tag("EditRecordedByComposite")<
  EditRecordedByComposite,
  true
>() {}

export const recordEdit = Effect.fn("recordEdit")(function* (
  db: Database,
  input: RecordEditInput
) {
  const user = yield* ActingUser;
  if (Option.isSome(yield* Effect.serviceOption(EditRecordedByComposite))) {
    return;
  }
  const resolved = yield* resolveTarget(db, input);
  if (resolved === undefined) return;
  yield* tryDb(() =>
    db.insert(edits).values({
      userId: user.id,
      courseId: resolved.courseId,
      branch: resolved.branch,
      entityKind: input.kind,
      entityLineage: resolved.lineage,
      action: input.action,
      commitId: input.commitId ?? null,
    })
  );
});

export const recordEdits = Effect.fn("recordEdits")(function* (
  db: Database,
  kind: EditEntityKind,
  ids: readonly string[],
  action: EditAction
) {
  for (const id of new Set(ids)) {
    yield* recordEdit(db, { kind, id, action });
  }
});

export const asOneEdit = <A, E, R>(
  db: Database,
  write: Effect.Effect<A, E, R>,
  edits: (result: A) => readonly RecordEditInput[]
) =>
  Effect.gen(function* () {
    const result = yield* write.pipe(
      Effect.provideService(EditRecordedByComposite, true)
    );
    for (const edit of edits(result)) yield* recordEdit(db, edit);
    return result;
  });

export const movedByReorder = (
  before: ReadonlyMap<string, number>,
  after: readonly { readonly id: string; readonly order: number }[]
): string[] => {
  const sequence = after
    .flatMap((row) => {
      const was = before.get(row.id);
      return was === undefined ? [] : [{ id: row.id, order: row.order, was }];
    })
    .sort((a, b) => a.order - b.order);
  const runs: { length: number; previous: number }[] = [];
  let best = -1;
  sequence.forEach((row, i) => {
    let run = { length: 1, previous: -1 };
    sequence.slice(0, i).forEach((earlier, j) => {
      const earlierLength = runs[j]?.length ?? 0;
      if (earlier.was < row.was && earlierLength + 1 > run.length) {
        run = { length: earlierLength + 1, previous: j };
      }
    });
    runs.push(run);
    if (best === -1 || run.length > (runs[best]?.length ?? 0)) best = i;
  });
  const kept = new Set<string>();
  for (let i = best; i !== -1; i = runs[i]?.previous ?? -1) {
    const row = sequence[i];
    if (row) kept.add(row.id);
  }
  return sequence.filter((row) => !kept.has(row.id)).map((row) => row.id);
};

export interface EditLogFilter {
  readonly course?: string;
  readonly user?: string;
  readonly lineage?: string;
  readonly action?: EditAction;
  readonly since?: string;
  readonly until?: string;
  readonly limit?: number;
}

export interface EditLogEntry {
  readonly id: string;
  readonly at: Date;
  readonly user: string;
  readonly courseId: string | null;
  readonly branch: string;
  readonly kind: EditEntityKind;
  readonly lineage: string;
  readonly action: EditAction;
  readonly commitId: string | null;
  readonly jobId: string | null;
  readonly backfilled: boolean;
}

export const createEditLogOperations = (db: Database) => {
  const listEdits = Effect.fn("listEdits")(function* (
    filter: EditLogFilter = {}
  ) {
    const where = and(
      filter.course === undefined
        ? undefined
        : eq(edits.courseId, filter.course),
      filter.user === undefined
        ? undefined
        : or(eq(users.id, filter.user), eq(users.name, filter.user)),
      filter.lineage === undefined
        ? undefined
        : eq(edits.entityLineage, filter.lineage),
      filter.action === undefined ? undefined : eq(edits.action, filter.action),
      filter.since === undefined
        ? undefined
        : gte(edits.at, toDate(filter.since)),
      filter.until === undefined
        ? undefined
        : lte(edits.at, toDate(filter.until))
    );
    const rows = yield* tryDb(() =>
      db
        .select({ edit: edits, user: users.name })
        .from(edits)
        .innerJoin(users, eq(users.id, edits.userId))
        .where(where)
        .orderBy(desc(edits.at), desc(edits.id))
        .limit(filter.limit ?? 1000)
    );
    return rows.map(({ edit, user }): EditLogEntry => ({
      id: edit.id,
      at: edit.at,
      user,
      courseId: edit.courseId,
      branch: edit.branch,
      kind: edit.entityKind,
      lineage: edit.entityLineage,
      action: edit.action,
      commitId: edit.commitId,
      jobId: edit.jobId,
      backfilled: edit.backfilled,
    }));
  });

  return { listEdits };
};

export class EditLogService extends Effect.Service<EditLogService>()(
  "EditLogService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return createEditLogOperations(db);
    }),
  }
) {}
