import { landOnMain, onFixtureBranch } from "../test-utils/fixture-branch.js";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { eq, sql } from "drizzle-orm";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { DrizzleService, type Database } from "./drizzle-service.server.js";
import { makeDuplicateCourse } from "./db-course-duplicate.server.js";
import { copyVideoImpl } from "./db-video-operations.copy.server.js";
import { createVideoFromSelectionImpl } from "./db-video-from-selection.server.js";
import { createShortOperationsUnwrapped } from "./db-short-create.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";
import {
  COPY_PATHS,
  countCarriedBelow,
  shortName,
  tablesBelow,
  type CopyPathName as PathName,
} from "./version-copy-manifest.js";
import { ActingUser } from "./acting-user.js";
import { createBranchOperations } from "./db-branch-operations.server.js";

const runAsTestUser = <A, E>(effect: Effect.Effect<A, E, ActingUser>) =>
  Effect.runPromise(Effect.provide(effect, ActingUser.test));

/**
 * The TABLE-level copy guard, for every copy path in COPY_PATHS. Hand-listed column
 * guards (db-duplicate-course-drift.test.ts) only see tables a path already
 * copies, which is how six child tables went uncopied by every path unnoticed.
 * Commit also has a schema-generated round trip
 * (db-version-copy.round-trip.test.ts) and checks itself at runtime
 * (version-copy-check.server.ts).
 *
 * This one derives, from the Drizzle schema's foreign keys, every table that
 * hangs below each copy path's root — the Draft for Commit and
 * duplicateCourse, a Video for the Video-level paths — and demands a decision for
 * each in version-copy-manifest.ts: `copied`, or `notCopied` with the reason. A new child table fails here
 * until someone decides. The end-to-end test then holds each decision to the
 * truth: a `copied` table must have rows under the copy, a `notCopied` one none.
 */

// ---------------------------------------------------------------------------

let testDb: TestDb;
let versionLayer: Layer.Layer<CommitOperationsService | ActingUser>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  versionLayer = CommitOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, testDb as any)),
    Layer.merge(ActingUser.test)
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const db = () => testDb as unknown as Database;

/** One live row in every table below a Draft. */
async function seedEveryTable() {
  const [course] = await testDb
    .insert(schema.courses)
    .values({ name: "Course" })
    .returning();
  const [version] = await testDb
    .insert(schema.commits)
    .values({ repoId: course!.id, name: "v1" })
    .returning();
  const [section] = await testDb
    .insert(schema.sections)
    .values({ commitId: version!.id, title: "Section", order: 1 })
    .returning();
  const sectionId = section!.id;
  const [goal, prerequisite] = await testDb
    .insert(schema.learningGoals)
    .values([
      { commitId: section?.commitId, title: "Goal", order: 1 },
      {
        commitId: section?.commitId,
        title: "Prerequisite",
        order: 2,
      },
    ])
    .returning();
  if (!goal || !prerequisite) throw new Error("No goals");
  await testDb
    .insert(schema.learningGoalDependencies)
    .values({ dependentId: goal.id, prerequisiteId: prerequisite.id });
  const [lesson] = await testDb
    .insert(schema.lessons)
    .values({ sectionId, title: "Lesson", order: 1 })
    .returning();
  const [video] = await testDb
    .insert(schema.videos)
    .values({ lessonId: lesson!.id, title: "v.mp4", originalFootagePath: "/f" })
    .returning();
  const videoId = video!.id;
  const [clip] = await testDb
    .insert(schema.clips)
    .values({
      videoId,
      videoFilename: "take.mp4",
      sourceStartTime: 0,
      sourceEndTime: 5,
      order: "a0",
      text: "hi",
    })
    .returning();
  const clipId = clip!.id;
  const [session] = await testDb
    .insert(schema.recordingSessions)
    .values({
      videoId,
      cameraFilePath: "camera.mkv",
      screenFilePath: "screen.mkv",
      micFilePath: "take.mp4",
    })
    .returning();
  await testDb
    .insert(schema.recordingSessionSceneEvents)
    .values({ recordingSessionId: session!.id, fileTime: 0, scene: "Camera" });
  await testDb.insert(schema.chatHighlights).values({
    videoId,
    recordingSessionId: session!.id,
    broadcastId: "broadcast",
    messageId: "message",
    author: "@fake_viewer",
    text: "Fake question",
    shownAtMs: 1_000,
  });
  await testDb
    .update(schema.clips)
    .set({ recordingSessionId: session!.id })
    .where(eq(schema.clips.id, clipId));
  await testDb
    .insert(schema.clipWebLinks)
    .values({ clipId, url: "https://example.com" });
  await testDb
    .insert(schema.clipTranscriptWords)
    .values({ clipId, start: 0, end: 0.5, text: "hi" });
  await testDb.insert(schema.overlays).values({
    clipId,
    at: 1,
    durationInSeconds: 2,
    title: "Term",
    description: "Definition",
  });
  await testDb
    .insert(schema.clipLayers)
    .values({ clipId, position: 0, kind: "scene", volume: 0.5 });
  const [agentSession] = await testDb
    .insert(schema.agentSessions)
    .values({ sourceSessionId: "claude-session" })
    .returning();
  await testDb.insert(schema.agentSessionEntries).values({
    agentSessionId: agentSession!.id,
    clipId,
    footageTime: 1,
    sequence: 0,
    kind: "userPrompt",
    text: "Hi",
  });
  const [chapter] = await testDb
    .insert(schema.chapters)
    .values({ videoId, name: "Chapter", order: "a0" })
    .returning();
  if (!chapter) throw new Error("No chapter");
  await testDb
    .insert(schema.chapterLearningGoals)
    .values({ chapterId: chapter.id, learningGoalId: goal.id });
  const [mockup] = await testDb
    .insert(schema.clipMockups)
    .values({
      videoId,
      line: "Line",
      imagePath: "a.png",
      audioPath: "a.wav",
      durationSeconds: 1,
      order: "a0",
      chapterId: chapter.id,
    })
    .returning();
  await testDb.insert(schema.clipMockupComments).values([
    { videoId, clipMockupId: mockup!.id, body: "Note" },
    { videoId, chapterId: chapter.id, body: "Chapter note" },
  ]);
  await testDb
    .insert(schema.thumbnails)
    .values({ videoId, layers: [], filePath: null });
  await testDb.insert(schema.videoPosts).values({ videoId, platform: "x" });
  await testDb
    .insert(schema.writerChats)
    .values({ videoId, fieldId: "video-body", mode: "article", messages: [] });
  await testDb
    .insert(schema.postingQueueEntries)
    .values({ videoId, order: "a0" });
  await testDb.insert(schema.activeTimeSpans).values({
    id: crypto.randomUUID(),
    activity: "editing",
    courseId: course?.id,
    videoId,
    startedAt: sql`now()`,
    endedAt: sql`now()`,
  });
  return { course: course!, version: version!, video: video! };
}

/** Runs one copy path; returns the root row the copy hangs below. */
const RUN_PATH: Record<
  PathName,
  (seed: Awaited<ReturnType<typeof seedEveryTable>>) => Promise<string>
> = {
  commit: async ({ course }) => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const versionOps = yield* CommitOperationsService;
        return yield* onFixtureBranch(
          versionOps.commitDraft({
            courseId: course.id,
            name: "v1",
            description: "",
          })
        );
      }).pipe(Effect.provide(versionLayer))
    );
    return result.commit.id;
  },
  branchCreate: async ({ course }) => {
    const branch = await Effect.runPromise(
      Effect.gen(function* () {
        const versionOps = yield* CommitOperationsService;
        const { commit } = yield* onFixtureBranch(
          versionOps.commitDraft({
            courseId: course.id,
            name: "v1",
            description: "",
          })
        );
        yield* Effect.promise(() => landOnMain(testDb, course.id, commit.id));
        return yield* createBranchOperations(db()).createBranch(
          course.id,
          "work"
        );
      }).pipe(Effect.provide(versionLayer))
    );
    const [draft] = await testDb
      .select({ id: schema.commits.id })
      .from(schema.commits)
      .where(eq(schema.commits.branchId, branch.id));
    if (draft === undefined) throw new Error("the Branch has no Draft");
    return draft.id;
  },
  duplicateCourse: async ({ course }) => {
    const result = await Effect.runPromise(
      onFixtureBranch(
        makeDuplicateCourse(db())({
          sourceCourseId: course.id,
          name: "Copy",
        })
      ).pipe(Effect.provide(ActingUser.test))
    );
    return result.version.id;
  },
  videoCopy: async ({ video }) =>
    Effect.runPromise(
      copyVideoImpl(db(), {
        sourceVideoId: video.id,
        newTitle: "Copy",
        copyClips: true,
        copyScript: true,
        renameOld: true,
      })
    ),
  createVideoFromSelection: async ({ video }) => {
    const [clips, chapters] = await Promise.all([
      testDb.query.clips.findMany({
        where: (c, { eq }) => eq(c.videoId, video.id),
      }),
      testDb.query.chapters.findMany({
        where: (c, { eq }) => eq(c.videoId, video.id),
      }),
    ]);
    const copy = await Effect.runPromise(
      createVideoFromSelectionImpl(db(), {
        sourceVideoId: video.id,
        clipIds: clips.map((c) => c.id),
        chapterIds: chapters.map((c) => c.id),
        title: "Selection",
        mode: "copy",
      })
    );
    return copy.id;
  },
  shortCreate: async ({ video }) => {
    const clips = await testDb.query.clips.findMany({
      where: (c, { and, eq }) =>
        and(eq(c.videoId, video.id), eq(c.archived, false)),
      orderBy: (c) => c.order,
    });
    const short = await runAsTestUser(
      createShortOperationsUnwrapped(db()).createShortFromRanges({
        name: "Short",
        parts: clips.map((c) => ({
          kind: "copy" as const,
          clipId: c.id,
          sourceStartTime: c.sourceStartTime,
          sourceEndTime: c.sourceEndTime,
        })),
      })
    );
    return short.id;
  },
};

const sourceRootId = (
  path: PathName,
  seed: Awaited<ReturnType<typeof seedEveryTable>>
) =>
  COPY_PATHS[path].root === schema.videos ? seed.video.id : seed.version.id;

describe("copy paths — table-level guard", () => {
  it("no path reaches the Planning Diagram or its Diagram Layout: they are the Course's, outside the Draft/Commit tree", () => {
    for (const spec of Object.values(COPY_PATHS)) {
      expect(tablesBelow(spec.root)).not.toContain(schema.planningDiagrams);
      expect(tablesBelow(spec.root)).not.toContain(schema.diagramLayoutRows);
    }
  });

  it("no path reaches the Branches or the Commit graph: they point at Commits from outside them", () => {
    for (const spec of Object.values(COPY_PATHS)) {
      expect(tablesBelow(spec.root)).not.toContain(schema.branches);
      expect(tablesBelow(spec.root)).not.toContain(schema.branchEditors);
      expect(tablesBelow(spec.root)).not.toContain(schema.commitParents);
    }
  });

  for (const [path, spec] of Object.entries(COPY_PATHS) as Array<
    [PathName, (typeof COPY_PATHS)[PathName]]
  >) {
    it(`${path}: decides every table below ${shortName(spec.root)} (add a child table => this fails)`, () => {
      const below = tablesBelow(spec.root).map(shortName).sort();
      expect(
        below,
        `a table hangs below "${shortName(spec.root)}" with no decision for ${path}: classify it in COPY_PATHS.${path} as "copied", or { notCopied: "<why>" }`
      ).toEqual(Object.keys(spec.tables).sort());
    });

    it(`${path}: copies exactly the tables it says it does`, async () => {
      const seed = await seedEveryTable();
      const below = tablesBelow(spec.root);
      // A table with no source row could never fail the check below.
      for (const table of below) {
        expect(
          await countCarriedBelow(db(), path, table, sourceRootId(path, seed)),
          `seedEveryTable() leaves "${shortName(table)}" empty — give it a row`
        ).toBeGreaterThan(0);
      }

      const copyRootId = await RUN_PATH[path](seed);

      for (const table of below) {
        const name = shortName(table);
        const copied = await countCarriedBelow(db(), path, table, copyRootId);
        if (spec.tables[name] === "copied") {
          expect(copied, `${path} did not copy "${name}"`).toBeGreaterThan(0);
        } else {
          expect(copied, `${path} copied "${name}", declared notCopied`).toBe(
            0
          );
        }
      }
    });
  }
});
