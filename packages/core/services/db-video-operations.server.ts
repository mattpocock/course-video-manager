import { DrizzleService, type Database } from "./drizzle-service.server.js";
import { clipLayersRelation } from "./clip-layers-relation.js";
import { CourseOperationsService } from "./db-course-operations.server.js";
import {
  clips,
  chapters,
  videos,
  clipWebLinks,
  sections,
  lessons,
} from "../db/schema.js";
import {
  NotFoundError,
  UnknownDBServiceError,
  VideoTitleTakenError,
} from "./db-service-errors.js";
import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { Effect } from "effect";
import { copyVideoImpl } from "./db-video-operations.copy.server.js";
import { createShortOperationsUnwrapped } from "./db-short-create.server.js";
import {
  createVideoWriteOps,
  videoWriteMethods,
} from "./db-video-operations.write.server.js";
import {
  createWriterChatOps,
  writerChatWriteMethods,
} from "./db-writer-chat-operations.server.js";
import { transactionalizeWrites } from "./with-db-transaction.server.js";
import { makeUpdateVideoFields } from "./db-video-fields.server.js";
import type { VideoFormat } from "../features/videos/video-format.js";
import {
  requireDraftForLesson,
  requireDraftForVideo,
} from "./draft-guard.server.js";
import { bumpRev, type ExpectedRev } from "./stale-write-guard.server.js";
import { clipRecordingSessionRelation } from "./clip-recording-session-relation.js";
import { overlayExportRelation } from "./db-overlay-operations.server.js";
import {
  byTitle,
  createVideoNavigationOps,
  type VideoNavigationDeps,
} from "./db-video-navigation.server.js";
import { now } from "../features/time/clock.js";
import { asOneEdit, recordEdit } from "./edit-log.server.js";
import { createVideoFileCommitUseOps } from "./db-video-file-commit-uses.server.js";

const makeDbCall = <T>(fn: () => Promise<T>) => {
  return Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });
};

/** The Course navigation reader is only here to be handed onward. */
type VideoOpsDeps = VideoNavigationDeps;

const createVideoOperationsUnwrapped = (db: Database, deps: VideoOpsDeps) => {
  const { getCourseNavigationData } = deps;

  const assertVideoTitleAvailable = Effect.fn("assertVideoTitleAvailable")(
    function* (lessonId: string, title: string, excludeVideoId?: string) {
      const conditions = [
        eq(videos.lessonId, lessonId),
        eq(videos.title, title),
        eq(videos.archived, false),
      ];
      if (excludeVideoId) {
        conditions.push(ne(videos.id, excludeVideoId));
      }

      const existing = yield* makeDbCall(() =>
        db.query.videos.findFirst({
          where: and(...conditions),
          columns: { id: true },
        })
      );

      if (existing) {
        return yield* new VideoTitleTakenError({
          title,
          message: `Video name "${title}" is already taken in this lesson`,
        });
      }
    }
  );

  const getVideoDeepById = Effect.fn("getVideoById")(function* (id: string) {
    const video = yield* makeDbCall(() =>
      db.query.videos.findFirst({
        where: eq(videos.id, id),
        with: {
          lesson: {
            with: {
              section: {
                with: {
                  commit: {
                    with: {
                      repo: true,
                    },
                  },
                },
              },
            },
          },
        },
      })
    );

    if (!video) {
      return yield* new NotFoundError({
        type: "getVideoById",
        params: { id },
      });
    }

    return video;
  });

  const getStandaloneVideos = Effect.fn("getStandaloneVideos")(function* () {
    const standaloneVideos = yield* makeDbCall(() =>
      db.query.videos.findMany({
        where: and(
          isNull(videos.lessonId),
          isNull(videos.pitchId),
          eq(videos.archived, false)
        ),
        orderBy: desc(videos.updatedAt),
        limit: 5,
        with: {
          clips: {
            orderBy: asc(clips.order),
            where: eq(clips.archived, false),
          },
        },
      })
    );

    return standaloneVideos;
  });

  const getStandaloneVideosSidebar = Effect.fn("getStandaloneVideosSidebar")(
    function* () {
      const standaloneVideos = yield* makeDbCall(() =>
        db.query.videos.findMany({
          columns: { id: true, title: true },
          where: and(
            isNull(videos.lessonId),
            isNull(videos.pitchId),
            eq(videos.archived, false)
          ),
          orderBy: desc(videos.updatedAt),
          limit: 5,
        })
      );

      return standaloneVideos;
    }
  );

  const getAllStandaloneVideos = Effect.fn("getAllStandaloneVideos")(
    function* (opts?: { format?: VideoFormat }) {
      const conditions = [
        isNull(videos.lessonId),
        isNull(videos.pitchId),
        eq(videos.archived, false),
      ];
      if (opts?.format) {
        conditions.push(eq(videos.format, opts.format));
      }
      const standaloneVideos = yield* makeDbCall(() =>
        db.query.videos.findMany({
          where: and(...conditions),
          orderBy: desc(videos.updatedAt),
          with: {
            clips: {
              orderBy: asc(clips.order),
              where: eq(clips.archived, false),
              with: {
                overlays: overlayExportRelation,
                recordingSession: clipRecordingSessionRelation,
                layers: clipLayersRelation,
              },
            },
          },
        })
      );

      return standaloneVideos;
    }
  );

  const getArchivedStandaloneVideos = Effect.fn("getArchivedStandaloneVideos")(
    function* (opts?: { format?: VideoFormat }) {
      const conditions = [
        isNull(videos.lessonId),
        isNull(videos.pitchId),
        eq(videos.archived, true),
      ];
      if (opts?.format) {
        conditions.push(eq(videos.format, opts.format));
      }
      const archivedVideos = yield* makeDbCall(() =>
        db.query.videos.findMany({
          where: and(...conditions),
          orderBy: desc(videos.createdAt),
          with: {
            clips: {
              orderBy: asc(clips.order),
              where: eq(clips.archived, false),
              with: {
                overlays: overlayExportRelation,
                recordingSession: clipRecordingSessionRelation,
                layers: clipLayersRelation,
              },
            },
          },
        })
      );

      return archivedVideos;
    }
  );

  const getVideoWithClipsById = Effect.fn("getVideoWithClipsById")(function* (
    id: string,
    opts?: {
      withArchived?: boolean;
    }
  ) {
    const video = yield* makeDbCall(() =>
      db.query.videos.findFirst({
        where: eq(videos.id, id),
        with: {
          lesson: {
            with: {
              section: {
                with: {
                  commit: {
                    with: {
                      repo: true,
                    },
                  },
                },
              },
              videos: {
                columns: { id: true, title: true },
                where: eq(videos.archived, false),
              },
            },
          },
          clips: {
            orderBy: asc(clips.order),
            ...(opts?.withArchived ? {} : { where: eq(clips.archived, false) }),
            with: {
              overlays: overlayExportRelation,
              recordingSession: clipRecordingSessionRelation,
              layers: clipLayersRelation,
              diagramSnapshot: {
                with: {
                  diagram: {
                    columns: { name: true },
                  },
                },
              },
              webLinks: {
                orderBy: asc(clipWebLinks.capturedAt),
              },
            },
          },
          chapters: {
            orderBy: asc(chapters.order),
            ...(opts?.withArchived
              ? {}
              : { where: eq(chapters.archived, false) }),
          },
        },
      })
    );

    if (!video) {
      return yield* new NotFoundError({
        type: "getVideoWithClipsById",
        params: { id },
      });
    }

    return video;
  });

  /**
   * The Setup Instructions of a set of videos, keyed by video id. Powers the
   * Section Workbench's Setup Instructions tab, which re-attaches them to the
   * one section it narrows to (the course-view loader slims them away; see
   * `toSlimVideo`). Videos with no row / no id in the set are absent.
   */
  const getVideoSetupInstructionsByIds = Effect.fn(
    "getVideoSetupInstructionsByIds"
  )(function* (ids: string[]) {
    if (ids.length === 0) return {} as Record<string, string | null>;
    const rows = yield* makeDbCall(() =>
      db.query.videos.findMany({
        where: inArray(videos.id, ids),
        columns: { id: true, setupInstructions: true },
      })
    );
    return Object.fromEntries(
      rows.map((row) => [row.id, row.setupInstructions])
    ) as Record<string, string | null>;
  });

  /** Each Video's title, by id; ids with no Video are absent. */
  const getVideoTitlesByIds = Effect.fn("getVideoTitlesByIds")(function* (
    ids: readonly string[]
  ) {
    if (ids.length === 0) return new Map<string, string>();
    const rows = yield* makeDbCall(() =>
      db.query.videos.findMany({
        where: inArray(videos.id, [...ids]),
        columns: { id: true, title: true },
      })
    );
    return new Map(rows.map((row) => [row.id, row.title] as const));
  });

  const getVideoWithLessonById = Effect.fn("getVideoWithLessonById")(function* (
    id: string
  ) {
    const video = yield* makeDbCall(() =>
      db.query.videos.findFirst({
        where: eq(videos.id, id),
        with: {
          lesson: {
            with: {
              section: {
                with: {
                  commit: {
                    with: {
                      repo: true,
                    },
                  },
                },
              },
              videos: {
                where: eq(videos.archived, false),
              },
            },
          },
        },
      })
    );

    if (!video) {
      return yield* new NotFoundError({
        type: "getVideoWithLessonById",
        params: { id },
      });
    }

    return video;
  });

  /**
   * The Article Writer's "More?": the next Video after this one, in course
   * order (Section, Lesson, then Video title) inside this Video's own Course
   * Version, that still needs its Body written: the Body is empty or only
   * whitespace, and it has at least one live Clip. Archived Sections, Lessons,
   * Videos and Clips are skipped. Never wraps; `null` once none is left, or
   * for a Standalone Video.
   */
  const getNextVideoNeedingBody = Effect.fn("getNextVideoNeedingBody")(
    function* (videoId: string) {
      const current = yield* getVideoWithLessonById(videoId);
      if (!current.lesson) return null;
      const commitId = current.lesson.section.commitId;

      const versionSections = yield* makeDbCall(() =>
        db.query.sections.findMany({
          where: and(
            eq(sections.commitId, commitId),
            isNull(sections.archivedAt)
          ),
          orderBy: asc(sections.order),
          columns: { id: true },
          with: {
            lessons: {
              where: eq(lessons.archived, false),
              orderBy: asc(lessons.order),
              columns: { id: true },
              with: {
                videos: {
                  where: eq(videos.archived, false),
                  columns: { id: true, title: true, body: true },
                  with: {
                    clips: {
                      where: eq(clips.archived, false),
                      columns: { id: true },
                      limit: 1,
                    },
                  },
                },
              },
            },
          },
        })
      );

      const inCourseOrder = versionSections.flatMap((section) =>
        section.lessons.flatMap((lesson) => byTitle(lesson.videos))
      );
      const currentIndex = inCourseOrder.findIndex((v) => v.id === videoId);
      if (currentIndex === -1) return null;

      const next = inCourseOrder
        .slice(currentIndex + 1)
        .find((v) => (v.body ?? "").trim() === "" && v.clips.length > 0);
      return next?.id ?? null;
    }
  );

  const createVideo = Effect.fn("createVideo")(function* (
    lessonId: string,
    video: {
      title: string;
      originalFootagePath: string;
    }
  ) {
    yield* requireDraftForLesson(db, lessonId);
    yield* assertVideoTitleAvailable(lessonId, video.title);

    const videoResults = yield* makeDbCall(() =>
      db
        .insert(videos)
        .values({ ...video, lessonId })
        .returning()
    );

    const videoResult = videoResults[0];

    if (!videoResult) {
      return yield* new UnknownDBServiceError({
        cause: "No video was returned from the database",
      });
    }

    yield* recordEdit(db, {
      kind: "video",
      id: videoResult.id,
      action: "create",
    });
    return videoResult;
  });

  const createStandaloneVideo = Effect.fn("createStandaloneVideo")(
    function* (video: { title: string; format: VideoFormat }) {
      const videoResults = yield* makeDbCall(() =>
        db
          .insert(videos)
          .values({
            title: video.title,
            originalFootagePath: "",
            lessonId: null,
            format: video.format,
          })
          .returning()
      );

      const videoResult = videoResults[0];

      if (!videoResult) {
        return yield* new UnknownDBServiceError({
          cause: "No video was returned from the database",
        });
      }

      yield* recordEdit(db, {
        kind: "video",
        id: videoResult.id,
        action: "create",
      });
      return videoResult;
    }
  );

  const hasOriginalFootagePathAlreadyBeenUsed = Effect.fn(
    "hasOriginalFootagePathAlreadyBeenUsed"
  )(function* (originalFootagePath: string) {
    const foundVideo = yield* makeDbCall(() =>
      db.query.videos.findFirst({
        where: eq(videos.originalFootagePath, originalFootagePath),
      })
    );

    return !!foundVideo;
  });

  /**
   * Archive a Video — the soft delete behind both the UI's "delete video"
   * modal and `cvm video archive`. Works for ANY Video: a lesson-bound one is
   * gated on its owner being the Draft, a Standalone one belongs to no Draft
   * or Commit so the guard passes.
   *
   * Returns the archived row (and NotFoundError when the id is absent) so a
   * caller can echo what the database now holds — that is what the CLI's write
   * verbs all do.
   */
  const deleteVideo = Effect.fn("deleteVideo")(function* (videoId: string) {
    yield* requireDraftForVideo(db, videoId);
    const [archivedVideo] = yield* makeDbCall(() =>
      db
        .update(videos)
        .set({ archived: true })
        .where(eq(videos.id, videoId))
        .returning()
    );

    if (!archivedVideo) {
      return yield* new NotFoundError({
        type: "deleteVideo",
        params: { videoId },
      });
    }

    yield* recordEdit(db, { kind: "video", id: videoId, action: "archive" });
    return archivedVideo;
  });

  const updateVideoTitle = Effect.fn("updateVideoTitle")(function* (opts: {
    videoId: string;
    title: string;
    expectedRev: ExpectedRev;
  }) {
    yield* requireDraftForVideo(db, opts.videoId);
    const rev = yield* bumpRev(db, "video", opts.videoId, opts.expectedRev);
    const video = yield* makeDbCall(() =>
      db.query.videos.findFirst({
        where: eq(videos.id, opts.videoId),
        columns: { lessonId: true, title: true },
      })
    );

    if (video && video.lessonId && video.title !== opts.title) {
      yield* assertVideoTitleAvailable(
        video.lessonId,
        opts.title,
        opts.videoId
      );
    }

    yield* makeDbCall(() =>
      db
        .update(videos)
        .set({ title: opts.title, updatedAt: now() })
        .where(eq(videos.id, opts.videoId))
    );
    yield* recordEdit(db, {
      kind: "video",
      id: opts.videoId,
      action: "update",
    });
    return { rev };
  });

  const writeOps = createVideoWriteOps(db);

  const updateVideoFieldsParts = makeUpdateVideoFields({
    ...writeOps,
    updateVideoTitle,
  });

  const updateVideoFields = (
    opts: Parameters<typeof updateVideoFieldsParts>[0]
  ) =>
    asOneEdit(db, updateVideoFieldsParts(opts), () => [
      { kind: "video", id: opts.videoId, action: "update" },
    ]);

  const copyVideo = Effect.fn("copyVideo")(function* (opts: {
    sourceVideoId: string;
    newTitle: string;
    copyClips: boolean;
    copyScript: boolean;
    renameOld: boolean;
  }) {
    yield* requireDraftForVideo(db, opts.sourceVideoId);
    const newVideoId = yield* copyVideoImpl(db, opts);
    yield* recordEdit(db, { kind: "video", id: newVideoId, action: "create" });
    return newVideoId;
  });

  const updateVideoLesson = Effect.fn("updateVideoLesson")(function* (opts: {
    videoId: string;
    lessonId: string;
  }) {
    yield* requireDraftForVideo(db, opts.videoId);
    yield* requireDraftForLesson(db, opts.lessonId);
    yield* makeDbCall(() =>
      db
        .update(videos)
        .set({ lessonId: opts.lessonId, updatedAt: now() })
        .where(eq(videos.id, opts.videoId))
    );
    yield* recordEdit(db, { kind: "video", id: opts.videoId, action: "move" });
  });

  /**
   * Get the 3 most recent videos (by createdAt) that have 10+ unarchived clips.
   * Used for generating dynamic few-shot examples for next-clip suggestions.
   * Excludes the current video being edited.
   */
  const getVideosForFewShotExamples = Effect.fn("getVideosForFewShotExamples")(
    function* (excludeVideoId?: string) {
      // Get all non-archived videos with their non-archived clips
      const allVideos = yield* makeDbCall(() =>
        db.query.videos.findMany({
          where: eq(videos.archived, false),
          orderBy: desc(videos.createdAt),
          with: {
            clips: {
              orderBy: asc(clips.order),
              where: eq(clips.archived, false),
            },
          },
        })
      );

      // Filter to videos with 10+ clips, excluding the current video
      const eligibleVideos = allVideos
        .filter(
          (video) =>
            video.clips.length >= 10 &&
            (excludeVideoId === undefined || video.id !== excludeVideoId)
        )
        .slice(0, 3);

      return eligibleVideos;
    }
  );

  const getReferenceVideoCandidates = Effect.fn("getReferenceVideoCandidates")(
    function* (opts: { lessonId: string; excludeVideoId: string }) {
      const candidates = yield* makeDbCall(() =>
        db.query.videos.findMany({
          where: and(
            eq(videos.lessonId, opts.lessonId),
            eq(videos.archived, false),
            ne(videos.id, opts.excludeVideoId)
          ),
          columns: { id: true, title: true },
          with: {
            clips: {
              where: eq(clips.archived, false),
              orderBy: asc(clips.order),
              columns: {
                id: true,
                order: true,
                text: true,
                transcribedAt: true,
                transcriptionStatus: true,
              },
            },
            chapters: {
              where: eq(chapters.archived, false),
              orderBy: asc(chapters.order),
              columns: { id: true, order: true, name: true, rev: true },
            },
          },
        })
      );

      return candidates;
    }
  );

  return {
    getReferenceVideoCandidates,
    getVideoDeepById,
    getStandaloneVideos,
    getStandaloneVideosSidebar,
    getAllStandaloneVideos,
    getArchivedStandaloneVideos,
    getVideoWithClipsById,
    getVideoWithLessonById,
    getNextVideoNeedingBody,
    getVideoSetupInstructionsByIds,
    getVideoTitlesByIds,
    createVideo,
    createStandaloneVideo,
    hasOriginalFootagePathAlreadyBeenUsed,
    deleteVideo,
    updateVideoTitle,
    copyVideo,
    updateVideoLesson,
    updateVideoFields,
    ...writeOps,
    ...createWriterChatOps(db),
    ...createShortOperationsUnwrapped(db),
    ...createVideoNavigationOps({ getCourseNavigationData }),
    ...createVideoFileCommitUseOps(db),
    getVideosForFewShotExamples,
  };
};

/** Each write runs in one txn with its draft-guard's version-row lock (#1403). */
const createVideoOperations = (db: Database, deps: VideoOpsDeps) =>
  transactionalizeWrites(db, (d) => createVideoOperationsUnwrapped(d, deps), [
    ...videoWriteMethods,
    ...writerChatWriteMethods,
  ]);

export class VideoOperationsService extends Effect.Service<VideoOperationsService>()(
  "VideoOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      const courseOps = yield* CourseOperationsService;
      return createVideoOperations(db, {
        getCourseNavigationData: courseOps.getCourseNavigationData,
      });
    }),
    dependencies: [CourseOperationsService.Default],
  }
) {}
