import { and, desc, eq, gte, lte, or } from "drizzle-orm";
import { Context, Effect, Option } from "effect";
import {
  branches,
  changeRequests,
  chapters,
  clipMockups,
  clips,
  clipMockupComments,
  clipWebLinks,
  commits,
  conflicts,
  courseMembers,
  courses,
  diagramComponents,
  diagrams,
  learningGoals,
  lessons,
  overlays,
  pitches,
  planningDiagrams,
  postingQueueEntries,
  sections,
  thumbnails,
  videos,
} from "../db/schema.js";
import { users } from "../db/schema-user.js";
import {
  edits,
  MAIN_BRANCH,
  type EditAction,
  type EditEntityKind,
  editEntityKindOf,
} from "../db/schema-edit.js";
import { toDate } from "../features/time/clock.js";
import { ActingUser } from "./acting-user.js";
import { RunningJob } from "./running-job.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import { DrizzleService, type Database } from "./drizzle-service.server.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export type RowEditKind = Exclude<
  EditEntityKind,
  "diagram-layout" | "branch-editor"
>;

export type EditTarget =
  | {
      readonly kind: RowEditKind;
      readonly id: string;
    }
  | {
      readonly kind: "diagram-layout";
      readonly lineage: string;
      readonly courseId: string;
    }
  | {
      readonly kind: "branch-editor";
      readonly branchId: string;
      readonly userId: string;
    };

export type RecordEditInput = EditTarget & {
  readonly action: EditAction;
  readonly commitId?: string | null;
  readonly note?: string | null;
};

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

const onMain = (courseId: string | null): Place => ({
  courseId,
  branch: MAIN_BRANCH,
});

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
  target: EditTarget
): Effect.Effect<Resolved | undefined, UnknownDBServiceError> => {
  if (target.kind === "diagram-layout") {
    return Effect.succeed({
      lineage: target.lineage,
      courseId: target.courseId,
      branch: MAIN_BRANCH,
    });
  }
  const walk = createCourseWalk(db);
  const onBranch = (branchId: string, lineageOf: (id: string) => string) =>
    walk
      .first(
        db
          .select({
            id: branches.id,
            courseId: branches.courseId,
            name: branches.name,
          })
          .from(branches)
          .where(eq(branches.id, branchId))
      )
      .pipe(
        Effect.map((row): Resolved | undefined =>
          row === undefined
            ? undefined
            : {
                lineage: lineageOf(row.id),
                courseId: row.courseId,
                branch: row.name,
              }
        )
      );
  if (target.kind === "branch-editor") {
    const { userId } = target;
    return onBranch(target.branchId, () => userId);
  }
  const { kind, id } = target;
  if (kind === "branch") return onBranch(id, (branchId) => branchId);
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
    case "course":
      return resolved(
        db.select({ id: courses.id }).from(courses).where(eq(courses.id, id)),
        (row) => row.id,
        (row) => Effect.succeed(onMain(row.id))
      );
    case "pitch":
      return resolved(
        db.select({ id: pitches.id }).from(pitches).where(eq(pitches.id, id)),
        (row) => row.id,
        () => Effect.succeed(NOWHERE)
      );
    case "diagram":
      return resolved(
        db
          .select({ id: diagrams.id })
          .from(diagrams)
          .where(eq(diagrams.id, id)),
        (row) => row.id,
        () => Effect.succeed(NOWHERE)
      );
    case "diagram-component":
      return resolved(
        db
          .select({ id: diagramComponents.id })
          .from(diagramComponents)
          .where(eq(diagramComponents.id, id)),
        (row) => row.id,
        () => Effect.succeed(NOWHERE)
      );
    case "thumbnail":
      return resolved(
        db
          .select({
            lineageId: thumbnails.lineageId,
            videoId: thumbnails.videoId,
          })
          .from(thumbnails)
          .where(eq(thumbnails.id, id)),
        (row) => row.lineageId,
        (row) => walk.ofVideo(row.videoId)
      );
    case "clip-mockup-comment":
      return resolved(
        db
          .select({
            id: clipMockupComments.id,
            videoId: clipMockupComments.videoId,
          })
          .from(clipMockupComments)
          .where(eq(clipMockupComments.id, id)),
        (row) => row.id,
        (row) => walk.ofVideo(row.videoId)
      );
    case "video-file":
      return resolved(
        db
          .select({ lineageId: videos.lineageId, lessonId: videos.lessonId })
          .from(videos)
          .where(eq(videos.id, id)),
        (row) => row.lineageId,
        (row) => walk.ofLesson(row.lessonId)
      );
    case "learning-goal-dependency":
      return resolved(
        db.select().from(learningGoals).where(eq(learningGoals.id, id)),
        (row) => row.lineageId,
        (row) =>
          row.commitId
            ? walk.ofVersion(row.commitId)
            : walk.ofSection(row.sectionId)
      );
    case "conflict":
      return resolved(
        db
          .select({
            id: conflicts.id,
            courseId: branches.courseId,
            branch: branches.name,
          })
          .from(conflicts)
          .innerJoin(branches, eq(branches.id, conflicts.branchId))
          .where(eq(conflicts.id, id)),
        (row) => row.id,
        (row) => Effect.succeed({ courseId: row.courseId, branch: row.branch })
      );
    case "change-request":
      return resolved(
        db
          .select({
            id: changeRequests.id,
            courseId: branches.courseId,
            branch: branches.name,
          })
          .from(changeRequests)
          .innerJoin(branches, eq(branches.id, changeRequests.branchId))
          .where(eq(changeRequests.id, id)),
        (row) => row.id,
        (row) => Effect.succeed({ courseId: row.courseId, branch: row.branch })
      );
    case "planning-diagram":
      return resolved(
        db
          .select({
            id: planningDiagrams.id,
            courseId: planningDiagrams.courseId,
          })
          .from(planningDiagrams)
          .where(eq(planningDiagrams.id, id)),
        (row) => row.id,
        (row) => Effect.succeed(onMain(row.courseId))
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
  const job = yield* Effect.serviceOption(RunningJob);
  yield* tryDb(() =>
    db.insert(edits).values({
      userId: user.id,
      courseId: resolved.courseId,
      branch: resolved.branch,
      entityKind: input.kind,
      entityLineage: resolved.lineage,
      action: input.action,
      commitId: input.commitId ?? null,
      note: input.note ?? null,
      jobId: Option.getOrNull(Option.map(job, (j) => j.id)),
    })
  );
});

export const recordEdits = Effect.fn("recordEdits")(function* (
  db: Database,
  kind: RowEditKind,
  ids: readonly string[],
  action: EditAction
) {
  for (const id of new Set(ids)) {
    yield* recordEdit(db, { kind, id, action });
  }
});

export const archiveAction = (archived: boolean | undefined): EditAction =>
  archived === undefined ? "update" : archived ? "archive" : "restore";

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
  readonly note: string | null;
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
      kind: editEntityKindOf(edit.entityKind),
      lineage: edit.entityLineage,
      action: edit.action,
      commitId: edit.commitId,
      jobId: edit.jobId,
      note: edit.note,
      backfilled: edit.backfilled,
    }));
  });

  const recordVideoFileEdit = Effect.fn("recordVideoFileEdit")(function* (
    videoId: string,
    action: VideoFileEditAction
  ) {
    yield* recordEdit(db, { kind: "video-file", id: videoId, action });
  });

  return { listEdits, recordVideoFileEdit };
};

export type VideoFileEditAction = Extract<
  EditAction,
  "create" | "update" | "delete"
>;

export class EditLogService extends Effect.Service<EditLogService>()(
  "EditLogService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return createEditLogOperations(db);
    }),
  }
) {}
