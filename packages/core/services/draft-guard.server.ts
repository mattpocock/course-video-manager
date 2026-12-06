import type { Database } from "./drizzle-service.server.js";
import {
  beats,
  chapters,
  clips,
  clipWebLinks,
  courseVersions,
  learningGoals,
  lessons,
  overlays,
  postingQueueEntries,
  sections,
  videos,
} from "../db/schema.js";
import {
  UnknownDBServiceError,
  VersionNotDraftError,
} from "./db-service-errors.js";
import { eq, inArray } from "drizzle-orm";
import { Effect } from "effect";

/**
 * Write-closure guards for the Draft and its Commits (issues #1348/#1403).
 *
 * Only the Draft (`commitState === "draft"`) accepts section / lesson /
 * video / clip writes; every Commit is immutable. Each DB write entry point
 * resolves its target's owning Draft or Commit through one of these guards
 * and fails with a typed VersionNotDraftError when the owner is not the
 * Draft.
 *
 * The commitState read is a `SELECT … FOR UPDATE` on the owner's row, held
 * until the enclosing transaction commits — so a guard is only race-safe when
 * it runs in the SAME transaction as the write it protects (see
 * transactionalizeWrites / withClipServiceWriteClosure). Commit takes the same
 * row lock before copying, so a write lands wholly before or wholly after a
 * Commit, never straddling it.
 *
 * Resolution rules:
 * - A target that does not exist passes through — the write itself no-ops or
 *   raises its own NotFoundError, exactly as before the guard existed.
 * - A Video with no Lesson (standalone / pitch-bound) belongs to no Draft
 *   or Commit, so no closure applies and the guard passes.
 *
 * Because every section/lesson/video/clip write funnels through one of these
 * guards before it is allowed to proceed, this is also where the Draft's
 * `hasChanges` flag is set: a Draft that passes the assertion is about to be
 * written to, so it is marked changed in the same transaction as the write
 * (see the schema.ts doc comment on `courseVersions.hasChanges`). A rejected
 * write (non-Draft target) never reaches the flip.
 */

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

/**
 * Lock the version row FOR UPDATE, assert it is a Draft, and mark it changed.
 * A missing row passes through (see resolution rules above).
 */
const lockAndAssertDraft = Effect.fn("lockAndAssertDraft")(function* (
  db: Database,
  versionId: string
) {
  const [version] = yield* makeDbCall(() =>
    db
      .select({
        id: courseVersions.id,
        commitState: courseVersions.commitState,
        hasChanges: courseVersions.hasChanges,
      })
      .from(courseVersions)
      .where(eq(courseVersions.id, versionId))
      .for("update")
  );
  if (!version) return;
  if (version.commitState !== "draft") {
    return yield* new VersionNotDraftError({
      versionId: version.id,
      commitState: version.commitState,
    });
  }
  if (!version.hasChanges) {
    yield* markVersionChanged(db, version.id);
  }
});

/** Flip a Draft's `hasChanges` flag on, once, inside the caller's transaction. */
const markVersionChanged = (db: Database, versionId: string) =>
  makeDbCall(() =>
    db
      .update(courseVersions)
      .set({ hasChanges: true })
      .where(eq(courseVersions.id, versionId))
  );

/** Guard a write scoped directly to a Draft or Commit id. */
export const requireDraft = (db: Database, versionId: string) =>
  lockAndAssertDraft(db, versionId);

/** Guard a write scoped to a Section. */
export const requireDraftForSection = Effect.fn("requireDraftForSection")(
  function* (db: Database, sectionId: string) {
    const section = yield* makeDbCall(() =>
      db.query.sections.findFirst({
        where: eq(sections.id, sectionId),
        columns: { repoVersionId: true },
      })
    );
    if (!section) return;
    yield* lockAndAssertDraft(db, section.repoVersionId);
  }
);

/**
 * Guard a batch write scoped to Sections: every DISTINCT owning version is
 * locked and asserted, so a mixed-version batch cannot slip a non-Draft
 * write past a first-element-only check.
 */
export const requireDraftForSections = Effect.fn("requireDraftForSections")(
  function* (db: Database, sectionIds: readonly string[]) {
    if (sectionIds.length === 0) return;
    const rows = yield* makeDbCall(() =>
      db.query.sections.findMany({
        where: inArray(sections.id, sectionIds),
        columns: { repoVersionId: true },
      })
    );
    for (const versionId of new Set(rows.map((r) => r.repoVersionId))) {
      yield* lockAndAssertDraft(db, versionId);
    }
  }
);

/** Guard a write scoped to a Lesson. */
export const requireDraftForLesson = Effect.fn("requireDraftForLesson")(
  function* (db: Database, lessonId: string) {
    const lesson = yield* makeDbCall(() =>
      db.query.lessons.findFirst({
        where: eq(lessons.id, lessonId),
        columns: { id: true },
        with: { section: { columns: { repoVersionId: true } } },
      })
    );
    if (!lesson?.section) return;
    yield* lockAndAssertDraft(db, lesson.section.repoVersionId);
  }
);

/** Guard a write scoped to a Learning Goal. */
export const requireDraftForLearningGoal = Effect.fn(
  "requireDraftForLearningGoal"
)(function* (db: Database, learningGoalId: string) {
  const [learningGoal] = yield* makeDbCall(() =>
    db
      .select({
        owner: learningGoals.repoVersionId,
        legacyOwner: sections.repoVersionId,
      })
      .from(learningGoals)
      .leftJoin(sections, eq(sections.id, learningGoals.sectionId))
      .where(eq(learningGoals.id, learningGoalId))
      .limit(1)
  );
  const versionId = learningGoal?.owner ?? learningGoal?.legacyOwner;
  if (!versionId) return;
  yield* lockAndAssertDraft(db, versionId);
});

/** Guard a batch write scoped to Lessons: every distinct owning version. */
export const requireDraftForLessons = Effect.fn("requireDraftForLessons")(
  function* (db: Database, lessonIds: readonly string[]) {
    if (lessonIds.length === 0) return;
    const rows = yield* makeDbCall(() =>
      db.query.lessons.findMany({
        where: inArray(lessons.id, lessonIds),
        columns: { id: true },
        with: { section: { columns: { repoVersionId: true } } },
      })
    );
    const versionIds = new Set(
      rows.flatMap((r) => (r.section ? [r.section.repoVersionId] : []))
    );
    for (const versionId of versionIds) {
      yield* lockAndAssertDraft(db, versionId);
    }
  }
);

/** Guard a write scoped to a Video (passes for standalone/pitch videos). */
export const requireDraftForVideo = Effect.fn("requireDraftForVideo")(
  function* (db: Database, videoId: string) {
    const video = yield* makeDbCall(() =>
      db.query.videos.findFirst({
        where: eq(videos.id, videoId),
        columns: { id: true },
        with: {
          lesson: {
            columns: { id: true },
            with: { section: { columns: { repoVersionId: true } } },
          },
        },
      })
    );
    if (!video?.lesson?.section) return;
    yield* lockAndAssertDraft(db, video.lesson.section.repoVersionId);
  }
);

/** Guard a write scoped to a Clip. */
export const requireDraftForClip = Effect.fn("requireDraftForClip")(function* (
  db: Database,
  clipId: string
) {
  const clip = yield* makeDbCall(() =>
    db.query.clips.findFirst({
      where: eq(clips.id, clipId),
      columns: { id: true, videoId: true },
    })
  );
  if (!clip) return;
  yield* requireDraftForVideo(db, clip.videoId);
});

/** Guard a batch write scoped to Clips: every distinct owning video. */
export const requireDraftForClips = Effect.fn("requireDraftForClips")(
  function* (db: Database, clipIds: readonly string[]) {
    if (clipIds.length === 0) return;
    const rows = yield* makeDbCall(() =>
      db.query.clips.findMany({
        where: inArray(clips.id, clipIds),
        columns: { videoId: true },
      })
    );
    for (const videoId of new Set(rows.map((r) => r.videoId))) {
      yield* requireDraftForVideo(db, videoId);
    }
  }
);

export const requireDraftForBeat = Effect.fn("requireDraftForBeat")(function* (
  db: Database,
  beatId: string
) {
  const beat = yield* makeDbCall(() =>
    db.query.beats.findFirst({
      where: eq(beats.id, beatId),
      columns: { id: true, videoId: true },
    })
  );
  if (!beat) return;
  yield* requireDraftForVideo(db, beat.videoId);
});

/** Guard a write scoped to a Chapter. */
export const requireDraftForChapter = Effect.fn("requireDraftForChapter")(
  function* (db: Database, chapterId: string) {
    const chapter = yield* makeDbCall(() =>
      db.query.chapters.findFirst({
        where: eq(chapters.id, chapterId),
        columns: { id: true, videoId: true },
      })
    );
    if (!chapter) return;
    yield* requireDraftForVideo(db, chapter.videoId);
  }
);

/** Guard a batch write scoped to Chapters: every distinct owning video. */
export const requireDraftForChapters = Effect.fn("requireDraftForChapters")(
  function* (db: Database, chapterIds: readonly string[]) {
    if (chapterIds.length === 0) return;
    const rows = yield* makeDbCall(() =>
      db.query.chapters.findMany({
        where: inArray(chapters.id, chapterIds),
        columns: { videoId: true },
      })
    );
    for (const videoId of new Set(rows.map((r) => r.videoId))) {
      yield* requireDraftForVideo(db, videoId);
    }
  }
);

/** Guard a write scoped to a Clip web link. */
export const requireDraftForClipWebLink = Effect.fn(
  "requireDraftForClipWebLink"
)(function* (db: Database, linkId: string) {
  const link = yield* makeDbCall(() =>
    db.query.clipWebLinks.findFirst({
      where: eq(clipWebLinks.id, linkId),
      columns: { id: true, clipId: true },
    })
  );
  if (!link) return;
  yield* requireDraftForClip(db, link.clipId);
});

/** Guard a write scoped to an Overlay (resolved through its anchor Clip). */
export const requireDraftForOverlay = Effect.fn("requireDraftForOverlay")(
  function* (db: Database, overlayId: string) {
    const overlay = yield* makeDbCall(() =>
      db.query.overlays.findFirst({
        where: eq(overlays.id, overlayId),
        columns: { id: true, clipId: true },
      })
    );
    if (!overlay) return;
    yield* requireDraftForClip(db, overlay.clipId);
  }
);

/**
 * Guard a write scoped to a Posting Queue entry (resolved through its Short).
 * A Short is usually standalone, so this passes; one inside a Lesson is
 * written only while its owner is the Draft.
 */
export const requireDraftForPostingQueueEntry = Effect.fn(
  "requireDraftForPostingQueueEntry"
)(function* (db: Database, entryId: string) {
  const [entry] = yield* makeDbCall(() =>
    db
      .select({ videoId: postingQueueEntries.videoId })
      .from(postingQueueEntries)
      .where(eq(postingQueueEntries.id, entryId))
  );
  if (!entry) return;
  yield* requireDraftForVideo(db, entry.videoId);
});

export const requireDraftVersion = requireDraft;
export const requireDraftVersionForSection = requireDraftForSection;
export const requireDraftVersionForSections = requireDraftForSections;
export const requireDraftVersionForLesson = requireDraftForLesson;
export const requireDraftVersionForLearningGoal = requireDraftForLearningGoal;
export const requireDraftVersionForLessons = requireDraftForLessons;
export const requireDraftVersionForVideo = requireDraftForVideo;
export const requireDraftVersionForClip = requireDraftForClip;
export const requireDraftVersionForClips = requireDraftForClips;
export const requireDraftVersionForChapter = requireDraftForChapter;
export const requireDraftVersionForChapters = requireDraftForChapters;
export const requireDraftVersionForClipWebLink = requireDraftForClipWebLink;
export const requireDraftVersionForOverlay = requireDraftForOverlay;
export const requireDraftVersionForPostingQueueEntry =
  requireDraftForPostingQueueEntry;
