import type { Database } from "./drizzle-service.server.js";
import {
  branches,
  chapters,
  clips,
  clipWebLinks,
  commits,
  learningGoals,
  lessons,
  overlays,
  postingQueueEntries,
  sections,
  videos,
} from "../db/schema.js";
import {
  NotDraftError,
  OffTargetBranchError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import { eq, inArray } from "drizzle-orm";
import { Effect, Option } from "effect";
import { authorize, authorizeBranch } from "./authorize.server.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import { branchRefused, openBranchNamed } from "./branch-lookup.server.js";
import { reportLanding, targetBranch } from "./target-branch.js";

/**
 * Write-closure guards for the Draft and its Commits (issues #1348/#1403).
 *
 * Only the Draft (`commitState === "draft"`) accepts section / lesson /
 * video / clip writes; every Commit is immutable. Each DB write entry point
 * resolves its target's owning Draft or Commit through one of these guards
 * and fails with a typed NotDraftError when the owner is not the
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
 * (see the schema.ts doc comment on `commits.hasChanges`). A rejected
 * write (non-Draft target) never reaches the flip.
 *
 * Every guard requires the Acting User in its context, so a write with no
 * User does not type-check: each runtime boundary provides one (see
 * `acting-user.ts`). Having found the owning Draft and its Course, the guard
 * asks `authorize` for `draft.edit` on that Course (#3009), before it says
 * anything about the Draft. A Video outside any Course (standalone, a Short)
 * is work outside a Course, which only an Admin may edit.
 *
 * Branches (#3029). Every Draft belongs to a Branch, edited under
 * `branch.edit` (its owner, its Branch Editors, Admins). `main` has no Draft
 * (#3040): a Draft found on it, or on a closed Branch, is refused. A request
 * that names no Target Branch where one is required (`cvm` without
 * `--branch`) is refused with the Course's open Branches. When the request
 * names a Target Branch (`cvm --branch`),
 * a row outside that Branch's Draft fails with OffTargetBranchError, which
 * the remote app answers by redirecting the request's ids to the rows of the
 * same Lineage on the Target Branch (`branch-redirect.server.ts`) and trying
 * once more. A write that lands records its Branch on the request, which
 * `cvm` prints.
 */

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

const assertOnTarget = Effect.fn("assertOnTarget")(function* (
  db: Database,
  version: { readonly id: string; readonly courseId: string },
  branch: { readonly id: string; readonly name: string } | undefined
) {
  const target = yield* targetBranch;
  if (Option.isNone(target)) return;
  if (target.value.name === null) {
    return yield* branchRefused(db, version.courseId, "", "branch-required");
  }
  const onTarget = yield* openBranchNamed(
    db,
    version.courseId,
    target.value.name
  );
  if (branch?.id !== onTarget.branch.id) {
    return yield* new OffTargetBranchError({
      courseId: version.courseId,
      versionId: version.id,
      fromBranch: branch?.name ?? MAIN_BRANCH_NAME,
      branch: onTarget.branch.name,
      targetDraftId: onTarget.draftId,
    });
  }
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
        id: commits.id,
        courseId: commits.repoId,
        commitState: commits.commitState,
        hasChanges: commits.hasChanges,
        branchId: commits.branchId,
      })
      .from(commits)
      .where(eq(commits.id, versionId))
      .for("update")
  );
  if (!version) return;
  const branchId = version.branchId;
  const branch =
    branchId === null
      ? undefined
      : yield* makeDbCall(() =>
          db.query.branches.findFirst({ where: eq(branches.id, branchId) })
        );
  yield* assertOnTarget(db, version, branch);
  const onBranch =
    branch !== undefined && branch.name !== MAIN_BRANCH_NAME
      ? branch
      : undefined;
  if (onBranch === undefined) {
    if (version.commitState !== "draft") {
      return yield* new NotDraftError({
        versionId: version.id,
        commitState: version.commitState,
      });
    }
    return yield* branchRefused(
      db,
      version.courseId,
      MAIN_BRANCH_NAME,
      "main-read-only"
    );
  }
  yield* authorizeBranch(db, "branch.edit", onBranch);
  if (version.commitState !== "draft") {
    return yield* new NotDraftError({
      versionId: version.id,
      commitState: version.commitState,
    });
  }
  if (onBranch.state !== "open") {
    return yield* branchRefused(db, version.courseId, onBranch.name, "closed");
  }
  if (!version.hasChanges) {
    yield* markVersionChanged(db, version.id);
  }
  yield* reportLanding(onBranch.name);
});

/** Flip a Draft's `hasChanges` flag on, once, inside the caller's transaction. */
const markVersionChanged = (db: Database, versionId: string) =>
  makeDbCall(() =>
    db
      .update(commits)
      .set({ hasChanges: true })
      .where(eq(commits.id, versionId))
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
        columns: { commitId: true },
      })
    );
    if (!section) return;
    yield* lockAndAssertDraft(db, section.commitId);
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
        columns: { commitId: true },
      })
    );
    for (const versionId of new Set(rows.map((r) => r.commitId))) {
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
        with: { section: { columns: { commitId: true } } },
      })
    );
    if (!lesson?.section) return;
    yield* lockAndAssertDraft(db, lesson.section.commitId);
  }
);

/** Guard a write scoped to a Learning Goal. */
export const requireDraftForLearningGoal = Effect.fn(
  "requireDraftForLearningGoal"
)(function* (db: Database, learningGoalId: string) {
  const [learningGoal] = yield* makeDbCall(() =>
    db
      .select({
        owner: learningGoals.commitId,
        legacyOwner: sections.commitId,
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
        with: { section: { columns: { commitId: true } } },
      })
    );
    const versionIds = new Set(
      rows.flatMap((r) => (r.section ? [r.section.commitId] : []))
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
            with: { section: { columns: { commitId: true } } },
          },
        },
      })
    );
    if (!video) return;
    if (!video.lesson) return yield* authorize(db, "draft.edit", null);
    if (!video.lesson.section) return;
    yield* lockAndAssertDraft(db, video.lesson.section.commitId);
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
