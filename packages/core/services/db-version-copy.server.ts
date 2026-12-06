import { type Database } from "./drizzle-service.server.js";
import {
  clips,
  chapters,
  lessons,
  sections,
  beats,
  clipMockups,
  clipMockupChapters,
  clipMockupComments,
  thumbnails,
  videos,
  learningGoals,
  learningGoalDependencies,
  beatLearningGoals,
  chapterLearningGoals,
} from "../db/schema.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import { asc, and, eq, isNull } from "drizzle-orm";
import { Effect } from "effect";
import { copiedVoice } from "../features/clip-mockups/voice-status.js";
import { assertCopyComplete } from "./version-copy-check.server.js";
import {
  commitDraft as commitDraftTransaction,
  commitDraftThen,
  type CommitDraftInput,
} from "./db-version-mutation.server.js";
import { startPublishIn } from "./db-version-lifecycle.server.js";
import {
  copyClipMockupCommentValues,
  newIdsFor,
} from "./clip-mockup-comment-copy.js";
import {
  clipChildrenWith,
  clipMockupsInCopiedChapters,
  copiedChapterId,
  copyBeatLearningGoalValues,
  copyChapterLearningGoalValues,
  copyClipChildren,
  copyLearningGoalDependencyValues,
  copyLearningGoalValues,
  fillMissingLearningGoalOwners,
  learningGoalsToCopy,
  insertInChunks,
} from "./copy-child-rows.js";
import { sourcesOfCopiedThumbnail } from "../lib/thumbnail-diagram-sources.js";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

const sameLineageIn = (transaction: Database, parentCommitId: string | null) =>
  Effect.gen(function* () {
    if (parentCommitId === null) {
      return {
        sections: new Map<string, string>(),
        lessons: new Map<string, string>(),
      };
    }
    const parentSections = yield* makeDbCall(() =>
      transaction.query.sections.findMany({
        where: eq(sections.repoVersionId, parentCommitId),
        columns: { id: true, lineageId: true },
        with: { lessons: { columns: { id: true, lineageId: true } } },
      })
    );
    return {
      sections: new Map(parentSections.map((s) => [s.lineageId, s.id])),
      lessons: new Map(
        parentSections.flatMap((s) => s.lessons).map((l) => [l.lineageId, l.id])
      ),
    };
  });

export const loadVersionTree = (transaction: Database, versionId: string) =>
  makeDbCall(() =>
    transaction.query.sections.findMany({
      where: and(
        eq(sections.repoVersionId, versionId),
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
                beats: {
                  orderBy: asc(beats.order),
                  where: eq(beats.archived, false),
                  with: { beatLearningGoals: true },
                },
                clipMockups: {
                  orderBy: asc(clipMockups.order),
                  where: eq(clipMockups.archived, false),
                },
                clipMockupChapters: {
                  orderBy: asc(clipMockupChapters.order),
                  where: eq(clipMockupChapters.archived, false),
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

export type VersionTree = Effect.Effect.Success<
  ReturnType<typeof loadVersionTree>
>;

export type VersionTreeVideo =
  VersionTree[number]["lessons"][number]["videos"][number];

export const loadVersionGoals = (transaction: Database, versionId: string) =>
  makeDbCall(() => learningGoalsToCopy(transaction, versionId));

export type VersionGoals = Effect.Effect.Success<
  ReturnType<typeof loadVersionGoals>
>;

export type GoalLinkValues = {
  readonly beats: (typeof beatLearningGoals.$inferInsert)[];
  readonly chapters: (typeof chapterLearningGoals.$inferInsert)[];
};

export const insertVideoChildren = (
  transaction: Database,
  sourceVideo: VersionTreeVideo,
  newVideoId: string,
  goalIds: ReadonlyMap<string, string>,
  sourceClips: VersionTreeVideo["clips"] = sourceVideo.clips
) =>
  Effect.gen(function* () {
    const clipIds = newIdsFor(sourceClips);
    if (sourceClips.length > 0) {
      yield* makeDbCall(() =>
        transaction.insert(clips).values(
          sourceClips.map((clip) => ({
            id: clipIds.get(clip.id)!,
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
            // Diagram Snapshots are shared per Diagram, not owned by a
            // Version, so the pin carries over verbatim (no remap).
            diagramSnapshotId: clip.diagramSnapshotId,
            // Shared, not copied: see SHARED_FOOTAGE in version-copy-manifest.ts.
            recordingSessionId: clip.recordingSessionId,
            sceneOverride: clip.sceneOverride,
            // NOT stamped `copy`: a Commit is a snapshot of the same
            // Videos, not a user-made copy, so each Clip keeps its
            // original's Clip Origin, as it keeps `createdAt`.
            // (The footage stats read only the Draft's Clips.)
            origin: clip.origin,
          }))
        )
      );
      yield* makeDbCall(() =>
        copyClipChildren(transaction, sourceClips, clipIds)
      );
    }

    const chapterIds = newIdsFor(sourceVideo.chapters);
    const chapterLinkValues = copyChapterLearningGoalValues(
      sourceVideo.chapters.flatMap((chapter) => chapter.chapterLearningGoals),
      chapterIds,
      (goalId) => goalIds.get(goalId)
    );
    if (sourceVideo.chapters.length > 0) {
      yield* makeDbCall(() =>
        transaction.insert(chapters).values(
          sourceVideo.chapters.flatMap((chapter) => {
            const id = chapterIds.get(chapter.id);
            return id === undefined
              ? []
              : [
                  {
                    id,
                    videoId: newVideoId,
                    name: chapter.name,
                    order: chapter.order,
                    archived: false,
                  },
                ];
          })
        )
      );
    }

    const beatIds = newIdsFor(sourceVideo.beats);
    const beatLinkValues = copyBeatLearningGoalValues(
      sourceVideo.beats.flatMap((beat) => beat.beatLearningGoals),
      beatIds,
      (goalId) => goalIds.get(goalId)
    );
    if (sourceVideo.beats.length > 0) {
      yield* makeDbCall(() =>
        transaction.insert(beats).values(
          sourceVideo.beats.map((beat) => ({
            id: beatIds.get(beat.id)!,
            videoId: newVideoId,
            kind: beat.kind,
            title: beat.title,
            description: beat.description,
            order: beat.order,
          }))
        )
      );
    }

    // Clip Mockups copy exactly as Beats do: `order` verbatim, and
    // `imagePath` stays valid because the snapshot keeps lineageId.
    const sourceClipMockups = clipMockupsInCopiedChapters(
      sourceVideo.clipMockups,
      chapterIds
    );
    const clipMockupIds = newIdsFor(sourceClipMockups);
    const clipMockupChapterIds = newIdsFor(sourceVideo.clipMockupChapters);
    if (sourceClipMockups.length > 0) {
      yield* makeDbCall(() =>
        transaction.insert(clipMockups).values(
          sourceClipMockups.map((clipMockup) => ({
            id: clipMockupIds.get(clipMockup.id)!,
            videoId: newVideoId,
            chapterId: copiedChapterId(clipMockup.chapterId, chapterIds),
            line: clipMockup.line,
            imagePath: clipMockup.imagePath,
            ...copiedVoice(clipMockup),
            order: clipMockup.order,
          }))
        )
      );
    }

    // Clip Mockup Chapters share the Clip Mockups' order space, so
    // verbatim `order` keeps the two interleaved as the source has them.
    if (sourceVideo.clipMockupChapters.length > 0) {
      yield* makeDbCall(() =>
        transaction.insert(clipMockupChapters).values(
          sourceVideo.clipMockupChapters.map((chapter) => ({
            id: clipMockupChapterIds.get(chapter.id)!,
            videoId: newVideoId,
            name: chapter.name,
            order: chapter.order,
          }))
        )
      );
    }

    const commentValues = copyClipMockupCommentValues(
      sourceVideo.clipMockupComments,
      newVideoId,
      {
        clipMockups: clipMockupIds,
        clipMockupChapters: clipMockupChapterIds,
        chapters: chapterIds,
      }
    );
    if (commentValues.length > 0) {
      yield* makeDbCall(() =>
        transaction.insert(clipMockupComments).values(commentValues)
      );
    }

    if (sourceVideo.thumbnails.length > 0) {
      yield* makeDbCall(() =>
        transaction.insert(thumbnails).values(
          sourceVideo.thumbnails.map((thumbnail) => ({
            videoId: newVideoId,
            layers: thumbnail.layers,
            filePath: thumbnail.filePath,
            thumbnailDiagram: thumbnail.thumbnailDiagram,
            diagramSearchText: thumbnail.diagramSearchText,
            diagramSources: sourcesOfCopiedThumbnail(thumbnail),
            selectedForUpload: thumbnail.selectedForUpload,
          }))
        )
      );
    }
    return {
      beats: beatLinkValues,
      chapters: chapterLinkValues,
    } satisfies GoalLinkValues;
  });

export const insertGoalLinks = (
  transaction: Database,
  links: ReadonlyArray<GoalLinkValues>
) =>
  makeDbCall(async () => {
    await insertInChunks(
      transaction,
      beatLearningGoals,
      links.flatMap((l) => l.beats)
    );
    await insertInChunks(
      transaction,
      chapterLearningGoals,
      links.flatMap((l) => l.chapters)
    );
  });

export const copyVersionIntoCommit = (
  transaction: Database,
  input: { sourceId: string; commitId: string; parentCommitId: string | null }
) =>
  Effect.gen(function* () {
    const previous = yield* sameLineageIn(transaction, input.parentCommitId);
    yield* makeDbCall(() =>
      fillMissingLearningGoalOwners(transaction, input.sourceId)
    );
    const sourceGoals = yield* loadVersionGoals(transaction, input.sourceId);
    const sourceSections = yield* loadVersionTree(transaction, input.sourceId);

    const videoIdMappings: Array<{
      sourceVideoId: string;
      newVideoId: string;
    }> = [];

    // Learning Goals get their new ids up front, version-wide: a Beat or a
    // Chapter may serve a Goal of another Lesson, and the links are written
    // last, once every Goal exists.
    const goalIds = newIdsFor(sourceGoals);
    const lessonIds = newIdsFor(
      sourceSections.flatMap((section) => section.lessons)
    );
    const links: GoalLinkValues[] = [];

    for (const sourceSection of sourceSections) {
      const [newSection] = yield* makeDbCall(() =>
        transaction
          .insert(sections)
          .values({
            repoVersionId: input.commitId,
            previousVersionSectionId:
              previous.sections.get(sourceSection.lineageId) ?? null,
            lineageId: sourceSection.lineageId,
            title: sourceSection.title,
            order: sourceSection.order,
            description: sourceSection.description,
          })
          .returning()
      );

      if (!newSection) continue;

      for (const sourceLesson of sourceSection.lessons) {
        const [newLesson] = yield* makeDbCall(() =>
          transaction
            .insert(lessons)
            .values({
              id: lessonIds.get(sourceLesson.id),
              sectionId: newSection.id,
              previousVersionLessonId:
                previous.lessons.get(sourceLesson.lineageId) ?? null,
              lineageId: sourceLesson.lineageId,
              order: sourceLesson.order,
              title: sourceLesson.title,
              description: sourceLesson.description,
              icon: sourceLesson.icon,
              priority: sourceLesson.priority,
              dependencies: sourceLesson.dependencies,
              authoringStatus: sourceLesson.authoringStatus,
              optional: sourceLesson.optional,
            })
            .returning()
        );

        if (!newLesson) continue;

        for (const sourceVideo of sourceLesson.videos) {
          const [newVideo] = yield* makeDbCall(() =>
            transaction
              .insert(videos)
              .values({
                lessonId: newLesson.id,
                lineageId: sourceVideo.lineageId,
                title: sourceVideo.title,
                originalFootagePath: sourceVideo.originalFootagePath,
                body: sourceVideo.body,
                description: sourceVideo.description,
                script: sourceVideo.script,
                setupInstructions: sourceVideo.setupInstructions,
                youtubeDraftTitle: sourceVideo.youtubeDraftTitle,
                youtubeDraftDescription: sourceVideo.youtubeDraftDescription,
                format: sourceVideo.format,
                recorder: sourceVideo.recorder,
              })
              .returning()
          );

          if (!newVideo) continue;

          videoIdMappings.push({
            sourceVideoId: sourceVideo.id,
            newVideoId: newVideo.id,
          });

          links.push(
            yield* insertVideoChildren(
              transaction,
              sourceVideo,
              newVideo.id,
              goalIds
            )
          );
        }
      }
    }

    yield* makeDbCall(() =>
      insertInChunks(
        transaction,
        learningGoals,
        copyLearningGoalValues(
          sourceGoals,
          { repoVersionId: input.commitId },
          goalIds,
          lessonIds
        )
      )
    );
    yield* insertGoalLinks(transaction, links);
    yield* makeDbCall(async () =>
      insertInChunks(
        transaction,
        learningGoalDependencies,
        await copyLearningGoalDependencyValues(transaction, goalIds)
      )
    );

    yield* assertCopyComplete(transaction, input.sourceId, input.commitId);

    return { videoIdMappings };
  });

/**
 * The Commit's copy, split out of db-version-operations.server.ts for the
 * repo's per-file token budget (same pattern as
 * db-version-lifecycle.server.ts and db-version-paths.server.ts). Everything
 * here answers one question — "what does a Commit carry?" — so the per-entity
 * insert list that grows with every new child table lives in one file of its
 * own, away from the version readers.
 *
 * A new child table of a Section, Lesson, Video, Clip or Beat must be decided
 * for this copy (and duplicateCourse, and the Video copy) in
 * version-copy-manifest.ts, or CI fails (copy-paths-table-guard.test.ts). The
 * copy then checks itself: `assertCopyComplete` refuses a Commit that is
 * missing rows of any `copied` table: live ones, and archived Clips.
 *
 * `commitDraft` (**Commit**, whose transaction lives in
 * db-version-mutation.server.ts) is spread into VersionOperationsService's
 * returned object, so callers see it as an ordinary service method.
 */
export const createVersionCopyOps = (db: Database) => {
  const commitDraft = Effect.fn("commitDraft")(function* (
    input: CommitDraftInput
  ) {
    return yield* commitDraftTransaction(db, input, copyVersionIntoCommit);
  });

  const commitDraftAndStartPublish = Effect.fn("commitDraftAndStartPublish")(
    function* (input: CommitDraftInput) {
      const { after: started } = yield* commitDraftThen(
        db,
        input,
        copyVersionIntoCommit,
        (transaction, commit) =>
          startPublishIn(transaction, {
            courseId: input.courseId,
            commitId: commit.id,
          })
      );
      return started;
    }
  );

  return { commitDraft, commitDraftAndStartPublish };
};
