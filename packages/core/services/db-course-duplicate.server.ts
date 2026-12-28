import type { Database } from "./drizzle-service.server.js";
import {
  clips,
  chapters,
  courses,
  commits,
  sections,
  lessons,
  clipMockups,
  clipMockupComments,
  thumbnails,
  videos,
  learningGoals,
  learningGoalDependencies,
  chapterLearningGoals,
} from "../db/schema.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import { copiedThumbnailValues } from "./thumbnail-path-rebase.js";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { readTreeRow } from "./draft-row.js";
import { recordEdit } from "./edit-log.server.js";
import { withDbTransaction } from "./with-db-transaction.server.js";
import { Data, Effect } from "effect";
import { copiedVoice } from "../features/clip-mockups/voice-status.js";
import {
  copyClipMockupCommentValues,
  newIdsFor,
} from "./clip-mockup-comment-copy.js";
import {
  clipChildrenWith,
  copyChapterLearningGoalValues,
  copyClipChildren,
  copyLearningGoalDependencyValues,
  copyLearningGoalValues,
  learningGoalsToCopy,
  insertInChunks,
  type ClipWithChildren,
} from "./copy-child-rows.js";
import {
  copiedLessonDependencies,
  lessonDependencyCopyFor,
} from "./lesson-dependency-copy.js";

/**
 * Another Course, archived or not, already holds the name the copy asked for.
 * Checked inside the copy's own transaction, under a lock on the name, so two
 * copies racing for one name cannot both commit.
 */
export class CourseNameTakenError extends Data.TaggedError(
  "CourseNameTakenError"
)<{ readonly name: string; readonly message: string }> {}

const makeDbCall = <T>(fn: () => Promise<T>) => {
  return Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });
};

/**
 * Deep-copies a course's Draft into a brand-new course: a single
 * fresh Draft, then every non-archived section (and its Learning
 * Goals) → lesson → video and each video's clips (with their Web Links,
 * Transcript Words and Overlays), chapters (with their Learning Goal links),
 * clip mockups and thumbnails — all in ONE
 * transaction, one batched insert per table, so a failure part-way leaves no
 * half-copied Course behind to block a retry under the same name. Split out of
 * `db-course-operations.server.ts` to keep that module under the file-token
 * cap.
 *
 * Returns the Video lineage pairs alongside the new course. Every duplicated
 * Video gets a FRESH `lineageId` — it is a new Video, not the same one in a
 * new version — and THREE things are keyed by one. Its copied Clip Mockups
 * keep `imagePath`/`audioPath` verbatim (#1669); its Video Files are a
 * directory the duplicate does not have yet; and its Thumbnails store
 * ABSOLUTE paths that, copied verbatim, aliased the SOURCE Video's PNGs
 * rather than stranding — so editing the copy's Thumbnail wrote over the
 * source's picture (#1674). The Thumbnail paths are rewritten onto the copy's
 * own lineage HERE, which is pure string work; moving the bytes is the
 * caller's, because `@cvm/core` is filesystem-free. The pairs are the only
 * thing it can hand over.
 */
export const makeDuplicateCourse = (db: Database) =>
  Effect.fn("duplicateCourse")(function* (input: {
    sourceCourseId: string;
    name: string;
    /**
     * The new Course's id, when the caller has already chosen it: a
     * `duplicate-course` Job names it up front, so a resumed run can tell
     * whether this copy already committed.
     */
    newCourseId?: string;
    /**
     * Commit the Course archived: the `duplicate-course` Job keeps it out of
     * sight until its files have copied, and only then un-archives it.
     */
    archived?: boolean;
  }) {
    // Fetch source course
    const sourceCourse = yield* makeDbCall(() =>
      db.query.courses.findFirst({
        where: eq(courses.id, input.sourceCourseId),
      })
    );

    if (!sourceCourse) {
      return yield* new NotFoundError({
        type: "duplicateCourse",
        params: { sourceCourseId: input.sourceCourseId },
      });
    }

    const treeRow = yield* readTreeRow;
    const draft = yield* makeDbCall(() =>
      db.query.commits.findFirst({
        where: and(eq(commits.repoId, input.sourceCourseId), treeRow),
      })
    );

    if (!draft) {
      return yield* new NotFoundError({
        type: "duplicateCourse",
        params: { sourceCourseId: input.sourceCourseId },
        message:
          "Source course has nothing to copy on that Branch: main is empty until its first Change Request merges",
      });
    }

    // Deep-copy from the source's Draft, excluding archived entities
    // except Clips (KEEPS_ARCHIVED_CLIPS in version-copy-manifest.ts)
    const sourceSections = yield* makeDbCall(() =>
      db.query.sections.findMany({
        where: and(
          eq(sections.commitId, draft.id),
          isNull(sections.archivedAt)
        ),
        orderBy: asc(sections.order),
        with: {
          lessons: {
            orderBy: asc(lessons.order),
            where: eq(lessons.archived, false),
            with: {
              videos: {
                orderBy: asc(videos.title),
                where: eq(videos.archived, false),
                with: {
                  // Archived Clips too, still archived: see KEEPS_ARCHIVED_CLIPS in
                  // version-copy-manifest.ts.
                  clips: {
                    orderBy: asc(clips.order),
                    with: clipChildrenWith,
                  },
                  chapters: {
                    orderBy: asc(chapters.order),
                    where: eq(chapters.archived, false),
                    with: { chapterLearningGoals: true },
                  },
                  clipMockups: {
                    orderBy: asc(clipMockups.order),
                    where: eq(clipMockups.archived, false),
                  },
                  clipMockupComments: true,
                  // An archived Thumbnail was deleted by the author: it stays behind.
                  thumbnails: { where: isNull(thumbnails.archivedAt) },
                },
              },
            },
          },
        },
      })
    );

    /** Source → duplicate, per Video, for the caller that owns the disk. */
    const videoLineageMappings: Array<{
      sourceLineageId: string;
      newLineageId: string;
      newVideoId: string;
    }> = [];

    // Every id is made up front, so each table goes in as one batched insert
    // rather than one round trip per row — and the whole copy is one
    // transaction: a failure part-way leaves no half-copied Course holding
    // the name, so the author can simply try again.
    const sourceGoals = yield* makeDbCall(() =>
      learningGoalsToCopy(db, draft.id)
    );
    const goalIds = newIdsFor(sourceGoals);
    const sourceLessons = sourceSections.flatMap((section) => section.lessons);
    const lessonIds = newIdsFor(sourceLessons);
    const lessonDependencyCopy = yield* makeDbCall(() =>
      lessonDependencyCopyFor(db, sourceLessons, lessonIds)
    );
    const sectionValues: (typeof sections.$inferInsert)[] = [];
    const lessonValues: (typeof lessons.$inferInsert)[] = [];
    const videoValues: (typeof videos.$inferInsert)[] = [];
    const clipValues: (typeof clips.$inferInsert)[] = [];
    const sourceClips: ClipWithChildren[] = [];
    const clipIds = new Map<string, string>();
    const chapterValues: (typeof chapters.$inferInsert)[] = [];
    const chapterLinkValues: (typeof chapterLearningGoals.$inferInsert)[] = [];
    const clipMockupValues: (typeof clipMockups.$inferInsert)[] = [];
    const commentValues: (typeof clipMockupComments.$inferInsert)[] = [];
    const thumbnailValues: (typeof thumbnails.$inferInsert)[] = [];

    const dependencyValues = yield* makeDbCall(() =>
      copyLearningGoalDependencyValues(db, goalIds)
    );

    const newCourseId = input.newCourseId ?? crypto.randomUUID();
    const newVersionId = crypto.randomUUID();

    for (const sourceSection of sourceSections) {
      const newSectionId = crypto.randomUUID();
      sectionValues.push({
        id: newSectionId,
        commitId: newVersionId,
        previousCommitSectionId: null,
        title: sourceSection.title,
        order: sourceSection.order,
        description: sourceSection.description,
      });

      for (const sourceLesson of sourceSection.lessons) {
        const newLessonId =
          lessonIds.get(sourceLesson.id) ?? crypto.randomUUID();
        lessonValues.push({
          id: newLessonId,
          sectionId: newSectionId,
          previousCommitLessonId: null,
          order: sourceLesson.order,
          title: sourceLesson.title,
          description: sourceLesson.description,
          icon: sourceLesson.icon,
          priority: sourceLesson.priority,
          dependencies: copiedLessonDependencies(
            sourceLesson.dependencies,
            lessonDependencyCopy
          ),
          authoringStatus: sourceLesson.authoringStatus,
          optional: sourceLesson.optional,
        });

        for (const sourceVideo of sourceLesson.videos) {
          const newVideoId = crypto.randomUUID();
          const newLineageId = crypto.randomUUID();
          videoValues.push({
            id: newVideoId,
            lineageId: newLineageId,
            lessonId: newLessonId,
            title: sourceVideo.title,
            originalFootagePath: sourceVideo.originalFootagePath,
            body: sourceVideo.body,
            description: sourceVideo.description,
            script: sourceVideo.script,
            setupInstructions: sourceVideo.setupInstructions,
            format: sourceVideo.format,
            recorder: sourceVideo.recorder,
          });
          videoLineageMappings.push({
            sourceLineageId: sourceVideo.lineageId,
            newLineageId,
            newVideoId,
          });

          for (const clip of sourceVideo.clips) {
            const id = crypto.randomUUID();
            clipIds.set(clip.id, id);
            sourceClips.push(clip);
            clipValues.push({
              id,
              videoId: newVideoId,
              videoFilename: clip.videoFilename,
              sourceStartTime: clip.sourceStartTime,
              sourceEndTime: clip.sourceEndTime,
              order: clip.order,
              archived: clip.archived,
              // When the take was filmed, which the footage stats date it by.
              createdAt: clip.createdAt,
              text: clip.text,
              transcribedAt: clip.transcribedAt,
              transcriptionStatus: clip.transcriptionStatus,
              scene: clip.scene,
              profile: clip.profile,
              pauseType: clip.pauseType,
              zoomType: clip.zoomType,
              diagramSnapshotId: clip.diagramSnapshotId,
              // Shared, not copied: see SHARED_FOOTAGE in version-copy-manifest.ts.
              recordingSessionId: clip.recordingSessionId,
              sceneOverride: clip.sceneOverride,
              // A duplicated Course is a user-made copy: the original Course
              // keeps its Clips, so these are not new filming (CLIP_ORIGINS).
              origin: "copy",
            });
          }

          const chapterCopies = sourceVideo.chapters.map((chapter) => ({
            chapter,
            id: crypto.randomUUID(),
          }));
          const chapterIds = new Map(
            chapterCopies.map(({ chapter, id }) => [chapter.id, id])
          );
          chapterLinkValues.push(
            ...copyChapterLearningGoalValues(
              sourceVideo.chapters.flatMap(
                (chapter) => chapter.chapterLearningGoals
              ),
              chapterIds,
              (goalId) => goalIds.get(goalId)
            )
          );
          chapterValues.push(
            ...chapterCopies.map(({ chapter, id }) => ({
              id,
              videoId: newVideoId,
              name: chapter.name,
              order: chapter.order,
              archived: false,
            }))
          );

          // Clip Mockups copy with verbatim shared `order`, archived rows already
          // filtered out by the read above.
          const sourceClipMockups = sourceVideo.clipMockups;
          const clipMockupIds = newIdsFor(sourceClipMockups);
          clipMockupValues.push(
            ...sourceClipMockups.map((clipMockup) => ({
              id: clipMockupIds.get(clipMockup.id)!,
              videoId: newVideoId,
              chapterId: null,
              line: clipMockup.line,
              imagePath: clipMockup.imagePath,
              ...copiedVoice(clipMockup),
              order: clipMockup.order,
            }))
          );
          commentValues.push(
            ...copyClipMockupCommentValues(
              sourceVideo.clipMockupComments,
              newVideoId,
              {
                clipMockups: clipMockupIds,
                chapters: chapterIds,
              }
            )
          );

          thumbnailValues.push(
            ...sourceVideo.thumbnails.map((thumbnail) =>
              copiedThumbnailValues(thumbnail, {
                videoId: newVideoId,
                sourceLineageId: sourceVideo.lineageId,
                newLineageId,
              })
            )
          );
        }
      }
    }

    const nameTaken = new CourseNameTakenError({
      name: input.name,
      message: "A course with this name already exists",
    });
    const { newCourse, newVersion } = yield* withDbTransaction(db, (tx) =>
      Effect.tryPromise({
        try: async () => {
          // Two copies under one name take turns here; the second then sees
          // the first's committed Course and stops.
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext(${`course-name:${input.name}`}))`
          );
          const [holder] = await tx
            .select({ id: courses.id })
            .from(courses)
            .where(eq(courses.name, input.name))
            .limit(1);
          if (holder) throw nameTaken;
          const [newCourse] = await tx
            .insert(courses)
            .values({
              id: newCourseId,
              name: input.name,
              memory: sourceCourse.memory,
              archived: input.archived ?? false,
            })
            .returning();
          // A single fresh Draft
          const [newVersion] = await tx
            .insert(commits)
            .values({ id: newVersionId, repoId: newCourseId, name: "v1.0" })
            .returning();

          // Parents before children, so every foreign key already resolves.
          await insertInChunks(tx, sections, sectionValues);
          await insertInChunks(tx, lessons, lessonValues);
          await insertInChunks(
            tx,
            learningGoals,
            copyLearningGoalValues(
              sourceGoals,
              { commitId: newVersionId, lineage: "fresh" },
              goalIds,
              lessonIds
            )
          );
          await insertInChunks(tx, videos, videoValues);
          await insertInChunks(tx, clips, clipValues);
          await copyClipChildren(tx, sourceClips, clipIds);
          await insertInChunks(tx, chapters, chapterValues);
          await insertInChunks(tx, clipMockups, clipMockupValues);
          await insertInChunks(tx, clipMockupComments, commentValues);
          await insertInChunks(tx, thumbnails, thumbnailValues);
          await insertInChunks(tx, chapterLearningGoals, chapterLinkValues);
          await insertInChunks(tx, learningGoalDependencies, dependencyValues);

          return { newCourse: newCourse!, newVersion: newVersion! };
        },
        catch: (e) =>
          e === nameTaken ? nameTaken : new UnknownDBServiceError({ cause: e }),
      }).pipe(
        Effect.tap(() =>
          recordEdit(tx, { kind: "course", id: newCourseId, action: "create" })
        )
      )
    );

    return {
      course: newCourse,
      version: newVersion,
      videoLineageMappings,
    };
  });
