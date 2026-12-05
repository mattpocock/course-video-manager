import { DrizzleService, type Database } from "./drizzle-service.server.js";
import { clipLayersRelation } from "./clip-layers-relation.js";
import {
  clips,
  chapters,
  lessons,
  courses,
  courseVersions,
  sections,
  videos,
} from "../db/schema.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import { asc, and, desc, eq, isNull } from "drizzle-orm";
import { isDraftVersion } from "./draft-version.js";
import { Effect } from "effect";
import { toTranscriptItems } from "../lib/transcript-builder.js";
import { projectVersionPaths, attachDerivedPaths } from "./path-projection.js";
import { overlayExportRelation } from "./db-overlay-operations.server.js";
import { clipRecordingSessionRelation } from "./clip-recording-session-relation.js";
import { createVersionLifecycleOps } from "./db-version-lifecycle.server.js";
import { createVersionPathOps } from "./db-version-paths.server.js";
import { createVersionCopyOps } from "./db-version-copy.server.js";
import { createVersionSuccessorOps } from "./db-version-successor.server.js";
import { createEntityRefOps } from "./db-entity-ref.server.js";
import { createCommitOps } from "./db-commit-ops.server.js";
import {
  revertHeadCommit,
  type RevertHeadCommitInput,
} from "./db-version-revert.server.js";

const makeDbCall = <T>(fn: () => Promise<T>) => {
  return Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });
};

const createVersionOperations = (db: Database) => {
  const successorOps = createVersionSuccessorOps(db);
  const getCourseVersions = Effect.fn("getCourseVersions")(function* (
    repoId: string
  ) {
    const versions = yield* makeDbCall(() =>
      db.query.courseVersions.findMany({
        where: eq(courseVersions.repoId, repoId),
        orderBy: desc(courseVersions.createdAt),
      })
    );
    return versions;
  });

  const getDraftVersion = Effect.fn("getDraftVersion")(function* (
    repoId: string
  ) {
    const version = yield* makeDbCall(() =>
      db.query.courseVersions.findFirst({
        where: and(eq(courseVersions.repoId, repoId), isDraftVersion),
      })
    );
    return version;
  });

  const getCourseVersionById = Effect.fn("getCourseVersionById")(function* (
    versionId: string
  ) {
    const version = yield* makeDbCall(() =>
      db.query.courseVersions.findFirst({
        where: eq(courseVersions.id, versionId),
      })
    );

    if (!version) {
      return yield* new NotFoundError({
        type: "getCourseVersionById",
        params: { versionId },
      });
    }

    return version;
  });

  const getCourseWithSectionsByVersion = Effect.fn(
    "getCourseWithSectionsByVersion"
  )(function* (opts: { repoId: string; versionId: string }) {
    const { repoId, versionId } = opts;
    const course = yield* makeDbCall(() =>
      db.query.courses.findFirst({
        where: eq(courses.id, repoId),
      })
    );

    if (!course) {
      return yield* new NotFoundError({
        type: "getCourseWithSectionsByVersion",
        params: { repoId, versionId },
      });
    }

    const versionSections = yield* makeDbCall(() =>
      db.query.sections.findMany({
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
                with: {
                  clips: {
                    orderBy: asc(clips.order),
                    where: eq(clips.archived, false),
                    with: {
                      overlays: overlayExportRelation,
                      recordingSession: clipRecordingSessionRelation,
                      layers: clipLayersRelation,
                      // What course.json's `sessionExtract` is built from.
                      agentSessionEntries: {
                        columns: { id: false, clipId: false },
                      },
                    },
                  },
                  chapters: {
                    orderBy: asc(chapters.order),
                    where: eq(chapters.archived, false),
                  },
                },
              },
            },
          },
        },
      })
    );

    return {
      ...course,
      sections: attachDerivedPaths(versionSections),
    };
  });

  const getCourseWithSectionsByVersionSlim = Effect.fn(
    "getCourseWithSectionsByVersionSlim"
  )(function* (opts: { repoId: string; versionId: string }) {
    const { repoId, versionId } = opts;
    const course = yield* makeDbCall(() =>
      db.query.courses.findFirst({
        where: eq(courses.id, repoId),
      })
    );

    if (!course) {
      return yield* new NotFoundError({
        type: "getCourseWithSectionsByVersionSlim",
        params: { repoId, versionId },
      });
    }

    const versionSections = yield* makeDbCall(() =>
      db.query.sections.findMany({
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
                with: {
                  clips: {
                    columns: {
                      id: true,
                      videoFilename: true,
                    },
                    orderBy: asc(clips.order),
                    where: eq(clips.archived, false),
                  },
                },
              },
            },
          },
        },
      })
    );

    return {
      ...course,
      sections: attachDerivedPaths(versionSections),
    };
  });

  const getVersionWithSections = Effect.fn("getVersionWithSections")(function* (
    versionId: string
  ) {
    const version = yield* makeDbCall(() =>
      db.query.courseVersions.findFirst({
        where: eq(courseVersions.id, versionId),
        with: {
          repo: true,
          sections: {
            where: isNull(sections.archivedAt),
            orderBy: asc(sections.order),
            with: {
              lessons: {
                orderBy: asc(lessons.order),
                where: eq(lessons.archived, false),
                with: {
                  videos: {
                    orderBy: asc(videos.title),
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
                      chapters: {
                        orderBy: asc(chapters.order),
                        where: eq(chapters.archived, false),
                      },
                    },
                  },
                },
              },
            },
          },
        },
      })
    );

    if (!version) {
      return yield* new NotFoundError({
        type: "getVersionWithSections",
        params: { versionId },
      });
    }

    return {
      ...version,
      sections: attachDerivedPaths(version.sections),
    };
  });

  const createCourseVersion = Effect.fn("createCourseVersion")(
    function* (input: { repoId: string; name: string }) {
      const [version] = yield* makeDbCall(() =>
        db.insert(courseVersions).values(input).returning()
      );

      if (!version) {
        return yield* new UnknownDBServiceError({
          cause: "No version was returned from the database",
        });
      }

      return version;
    }
  );

  const getVideoIdsForVersion = Effect.fn("getVideoIdsForVersion")(function* (
    versionId: string
  ) {
    const versionSections = yield* makeDbCall(() =>
      db.query.sections.findMany({
        where: and(
          eq(sections.repoVersionId, versionId),
          isNull(sections.archivedAt)
        ),
        with: {
          lessons: {
            where: eq(lessons.archived, false),
            with: {
              videos: {
                columns: {
                  id: true,
                },
              },
            },
          },
        },
      })
    );

    const videoIds: string[] = [];
    for (const section of versionSections) {
      for (const lesson of section.lessons) {
        for (const video of lesson.videos) {
          videoIds.push(video.id);
        }
      }
    }

    return videoIds;
  });

  const getAllVersionsWithStructure = Effect.fn("getAllVersionsWithStructure")(
    function* (repoId: string) {
      const versions = yield* makeDbCall(() =>
        db.query.courseVersions.findMany({
          where: eq(courseVersions.repoId, repoId),
          orderBy: desc(courseVersions.createdAt),
          with: {
            sections: {
              where: isNull(sections.archivedAt),
              orderBy: asc(sections.order),
              with: {
                lessons: {
                  orderBy: asc(lessons.order),
                  where: eq(lessons.archived, false),
                  with: {
                    videos: {
                      orderBy: asc(videos.title),
                      with: {
                        clips: {
                          orderBy: asc(clips.order),
                          where: eq(clips.archived, false),
                        },
                        chapters: {
                          orderBy: asc(chapters.order),
                          where: eq(chapters.archived, false),
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        })
      );

      return versions.map((version) => {
        const derivedPaths = projectVersionPaths(version.sections);
        return {
          id: version.id,
          name: version.name,
          description: version.description,
          commitState: version.commitState,
          createdAt: version.createdAt,
          sections: version.sections.map((s) => ({
            id: s.id,
            path: derivedPaths.get(s.id) ?? "",
            previousVersionSectionId: s.previousVersionSectionId,
            lessons: s.lessons.map((l) => ({
              id: l.id,
              path: derivedPaths.get(l.id) ?? "",
              previousVersionLessonId: l.previousVersionLessonId,
              authoringStatus: l.authoringStatus as "todo" | "done" | null,
              videos: l.videos.map((v) => ({
                id: v.id,
                title: v.title,
                transcript: toTranscriptItems(v.clips, v.chapters),
              })),
            })),
          })),
        };
      });
    }
  );

  return {
    ...createCommitOps({
      getCourseVersions,
      getDraftVersion,
      getCourseVersionById,
      getVersionWithSections,
      findVersionSuccessor: successorOps.findVersionSuccessor,
    }),
    getCourseVersions,
    getDraftVersion,
    getCourseVersionById,
    getCourseWithSectionsByVersion,
    getCourseWithSectionsByVersionSlim,
    getVersionWithSections,
    createCourseVersion,
    // commitDraft — Commit, the copy of the Draft
    // (split for the file token budget).
    ...createVersionCopyOps(db),
    revertHeadCommit: Effect.fn("revertHeadCommit")(function* (
      input: RevertHeadCommitInput
    ) {
      return yield* revertHeadCommit(db, input);
    }),
    // Publish Status: start, land, fail (issues #1348/#1401/#2825).
    ...createVersionLifecycleOps(db),
    getVideoIdsForVersion,
    getAllVersionsWithStructure,
    // resolveLessonDir / resolveSectionDir (split for the file token budget).
    ...createVersionPathOps(db),
    // findVersionSuccessor — an older version's id to its Draft equivalent.
    ...successorOps,
    // resolveEntityRef — any Section/Lesson/Video id or lineageId to the
    // Draft's row: THE resolver every CLI id argument goes through.
    ...createEntityRefOps(db, successorOps.findVersionSuccessor),
  };
};

export class VersionOperationsService extends Effect.Service<VersionOperationsService>()(
  "VersionOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return createVersionOperations(db);
    }),
  }
) {}
