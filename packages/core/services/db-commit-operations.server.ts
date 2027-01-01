import { DrizzleService, type Database } from "./drizzle-service.server.js";
import { clipLayersRelation } from "./clip-layers-relation.js";
import {
  clips,
  chapters,
  lessons,
  courses,
  commitParents,
  commits,
  sections,
  videos,
} from "../db/schema.js";
import { mainBranchHeadId } from "./branch-lookup.server.js";
import {
  AmbiguousCommitIdError,
  NotFoundError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import { MIN_COMMIT_ID_PREFIX } from "./commit-short-id.js";
import { asc, and, desc, eq, isNull, like, ne } from "drizzle-orm";
import {
  isCommitOrOpenDraft,
  readCommitOrDraftRow,
  readDraftRow,
  readTreeRow,
} from "./draft-row.js";
import { Effect } from "effect";
import { attachDerivedPaths } from "./path-projection.js";
import { overlayExportRelation } from "./db-overlay-operations.server.js";
import { clipRecordingSessionRelation } from "./clip-recording-session-relation.js";
import { createVersionLifecycleOps } from "./db-version-lifecycle.server.js";
import { createVersionPathOps } from "./db-version-paths.server.js";
import { createVersionCopyOps } from "./db-version-copy.server.js";
import { createVersionSuccessorOps } from "./db-version-successor.server.js";
import { createEntityRefOps } from "./db-entity-ref.server.js";
import { createCommitOps } from "./db-commit-ops.server.js";
import { createCommitStructureOps } from "./db-commit-structure.server.js";
import { revertCommit } from "./commit-revert.server.js";
import { goalPriorities, withLessonPriority } from "./lesson-priority-read.js";

const makeDbCall = <T>(fn: () => Promise<T>) => {
  return Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });
};

const madeByColumns = { columns: { id: true, name: true } } as const;

const parentsRelation = {
  columns: { parentId: true, position: true },
  orderBy: asc(commitParents.position),
} as const;

const createCommitOperations = (db: Database) => {
  const successorOps = createVersionSuccessorOps(db);
  const getDraftAndCommits = Effect.fn("getDraftAndCommits")(function* (
    repoId: string
  ) {
    const listed = yield* readCommitOrDraftRow;
    const versions = yield* makeDbCall(() =>
      db.query.commits.findMany({
        where: and(eq(commits.repoId, repoId), listed),
        orderBy: desc(commits.createdAt),
        with: { madeBy: madeByColumns, parents: parentsRelation },
      })
    );
    return versions;
  });

  const getCommitsAndOpenDrafts = Effect.fn("getCommitsAndOpenDrafts")(
    function* (repoId: string) {
      return yield* makeDbCall(() =>
        db.query.commits.findMany({
          where: and(eq(commits.repoId, repoId), isCommitOrOpenDraft),
          columns: { id: true },
        })
      );
    }
  );

  const findDraftRow = Effect.fn("findDraftRow")(function* (repoId: string) {
    const draftRow = yield* readDraftRow;
    const draft = yield* makeDbCall(() =>
      db.query.commits.findFirst({
        where: and(eq(commits.repoId, repoId), draftRow),
        with: { madeBy: madeByColumns },
      })
    );
    return draft;
  });

  const findTreeRow = Effect.fn("findTreeRow")(function* (repoId: string) {
    const treeRow = yield* readTreeRow;
    return yield* makeDbCall(() =>
      db.query.commits.findFirst({
        where: and(eq(commits.repoId, repoId), treeRow),
        with: { madeBy: madeByColumns },
      })
    );
  });

  const getDraftOrCommitById = Effect.fn("getDraftOrCommitById")(function* (
    versionId: string
  ) {
    const version = yield* makeDbCall(() =>
      db.query.commits.findFirst({
        where: eq(commits.id, versionId),
        with: { madeBy: madeByColumns },
      })
    );

    if (!version) {
      return yield* new NotFoundError({
        type: "getDraftOrCommitById",
        params: { versionId },
      });
    }

    return version;
  });

  const resolveCommitRef = Effect.fn("resolveCommitRef")(function* (
    ref: string
  ) {
    const exact = yield* makeDbCall(() =>
      db.query.commits.findFirst({
        where: eq(commits.id, ref),
        columns: { id: true },
      })
    );
    if (exact) return exact.id;
    const notFound = new NotFoundError({
      type: "resolveCommitRef",
      params: { commitId: ref },
      message: `No Commit ${ref}`,
    });
    if (ref.length < MIN_COMMIT_ID_PREFIX) return yield* notFound;
    const escaped = ref.replace(/[\\%_]/g, (c) => `\\${c}`);
    const matches = yield* makeDbCall(() =>
      db
        .select({ id: commits.id })
        .from(commits)
        .where(
          and(like(commits.id, `${escaped}%`), ne(commits.commitState, "draft"))
        )
        .orderBy(asc(commits.id))
        .limit(5)
    );
    const [only, second] = matches;
    if (only === undefined) return yield* notFound;
    if (second !== undefined) {
      return yield* new AmbiguousCommitIdError({
        prefix: ref,
        commitIds: matches.map((m) => m.id),
      });
    }
    return only.id;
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
          eq(sections.commitId, versionId),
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
          eq(sections.commitId, versionId),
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
      db.query.commits.findFirst({
        where: eq(commits.id, versionId),
        with: {
          madeBy: madeByColumns,
          parents: parentsRelation,
          repo: true,
          sections: {
            where: isNull(sections.archivedAt),
            orderBy: asc(sections.order),
            with: {
              lessons: {
                orderBy: asc(lessons.order),
                where: eq(lessons.archived, false),
                with: {
                  learningGoals: goalPriorities,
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
      sections: attachDerivedPaths(
        version.sections.map((section) => ({
          ...section,
          lessons: section.lessons.map(withLessonPriority),
        }))
      ),
    };
  });

  const createDraft = Effect.fn("createDraft")(function* (input: {
    repoId: string;
    name: string;
  }) {
    const [version] = yield* makeDbCall(() =>
      db
        .insert(commits)
        .values({ ...input, message: input.name })
        .returning()
    );

    if (!version) {
      return yield* new UnknownDBServiceError({
        cause: "No version was returned from the database",
      });
    }

    return version;
  });

  const getVideoIdsForVersion = Effect.fn("getVideoIdsForVersion")(function* (
    versionId: string
  ) {
    const versionSections = yield* makeDbCall(() =>
      db.query.sections.findMany({
        where: and(
          eq(sections.commitId, versionId),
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

  return {
    ...createCommitOps({
      getDraftAndCommits,
      findDraftRow,
      findTreeRow,
      getDraftOrCommitById,
      getVersionWithSections,
      findMainBranchHeadId: (courseId) => mainBranchHeadId(db, courseId),
      findVersionSuccessor: successorOps.findVersionSuccessor,
    }),
    getDraftAndCommits,
    getCommitsAndOpenDrafts,
    getDraftOrCommitById,
    resolveCommitRef,
    getCourseWithSectionsByVersion,
    getCourseWithSectionsByVersionSlim,
    getVersionWithSections,
    createDraft,
    ...createVersionCopyOps(db),
    revertCommit: Effect.fn("revertCommit")(function* (commitId: string) {
      return yield* revertCommit(db, commitId);
    }),
    ...createVersionLifecycleOps(db),
    getVideoIdsForVersion,
    ...createCommitStructureOps(db),
    ...createVersionPathOps(db),
    ...createEntityRefOps(db, successorOps.findVersionSuccessor),
  };
};

export class CommitOperationsService extends Effect.Service<CommitOperationsService>()(
  "CommitOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return createCommitOperations(db);
    }),
  }
) {}
