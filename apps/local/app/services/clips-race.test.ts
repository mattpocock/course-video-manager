/**
 * Regression tests for the clips-during-publish race (issues #1349/#1403),
 * deliberately independent of the Dropbox publish path: "publish" here is just
 * the Commit (commitDraft), which is the only step a clip write can race.
 *
 * The locked design: every guarded write runs its draft-guard check and its
 * insert in ONE transaction holding `SELECT … FOR UPDATE` on the owning
 * Draft row, and Commit takes the same row lock before copying — so a
 * write lands wholly before the copy (and is carried into the Commit) or
 * wholly after it (in the Draft only). A write naming a Commit's row fails
 * with the terminal NotDraftError. Never a stranded clip.
 */
import { onFixtureBranch } from "@/test-utils/fixture-branch";
import { describe, it, expect, beforeAll } from "vitest";
import { Effect, Exit, Layer } from "effect";
import type { TestDbClient } from "@/test-utils/test-db";
import {
  createTestDb,
  truncateAllTables,
  withQueryLog,
  type TestDb,
} from "@/test-utils/test-db";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { handleClipServiceEvent } from "@/services/clip-service-handler";
import { createClipOperations } from "@/services/db-clip-operations.server";
import { clips as clipsTable } from "@/db/schema";
import { eq } from "drizzle-orm";
import { ActingUser } from "@cvm/core/services/acting-user";

let testDb: TestDb;
let client: TestDbClient;

beforeAll(async () => {
  // An OBS append compares Footage paths in their root-relative form.
  process.env.STORAGE_ROOTS = "/mnt/t";
  const result = await createTestDb();
  testDb = result.testDb;
  client = result.client;
});

const makeRunner = (db: TestDb) => {
  const drizzleLayer = Layer.succeed(DrizzleService, db as any);
  const dbLayer = Layer.mergeAll(
    ActingUser.test,
    CourseOperationsService.Default,
    VideoOperationsService.Default,
    CommitOperationsService.Default,
    LessonSectionOperationsService.Default,
    ClipOperationsService.Default
  ).pipe(Layer.provide(drizzleLayer));

  return <A, E>(effect: Effect.Effect<A, E, any>) =>
    Effect.runPromise(
      effect.pipe(Effect.provide(dbLayer) as any)
    ) as Promise<A>;
};

const setup = async () => {
  await truncateAllTables(testDb);
  const run = makeRunner(testDb);

  const seeded = await run(
    Effect.gen(function* () {
      const courseOps = yield* CourseOperationsService;
      const versionOps = yield* CommitOperationsService;
      const lsOps = yield* LessonSectionOperationsService;
      const videoOps = yield* VideoOperationsService;

      const course = yield* courseOps.createCourse({ name: "race-course" });
      const version = yield* versionOps.createDraft({
        repoId: course.id,
        name: "",
      });
      const [section] = yield* lsOps.createSections({
        commitId: version.id,
        sections: [{ sectionPathWithNumber: "01-intro", sectionNumber: 1 }],
      });
      const [lesson] = yield* lsOps.createLessons(section!.id, [
        { lessonPathWithNumber: "01.01-welcome", lessonNumber: 1 },
      ]);
      const video = yield* videoOps.createVideo(lesson!.id, {
        title: "Problem",
        originalFootagePath: "/tmp/footage.mp4",
      });
      return { course, version, video };
    })
  );

  const commit = () =>
    run(
      onFixtureBranch(
        Effect.gen(function* () {
          const versionOps = yield* CommitOperationsService;
          return yield* versionOps.commitDraft({
            courseId: seeded.course.id,
            name: "v1.0.0",
            description: "First release",
          });
        })
      )
    );

  const clipCountForVideo = async (videoId: string) =>
    (
      await testDb.query.clips.findMany({
        where: eq(clipsTable.videoId, videoId),
      })
    ).length;

  return { ...seeded, run, commit, clipCountForVideo };
};

const failureTagOfExit = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit)
    ? Exit.match(exit, {
        onFailure: (cause) =>
          (cause as any).error?._tag ??
          JSON.stringify(cause, null, 2).match(/"_tag":\s*"(\w+)"/)?.[1],
        onSuccess: () => "no-error",
      })
    : "no-error";

describe("clips-during-publish race (#1403)", () => {
  const appendTo = (videoId: string) =>
    Effect.runPromiseExit(
      handleClipServiceEvent(testDb as any, {
        type: "append-clips",
        input: {
          videoId,
          insertionPoint: { type: "start" },
          clips: [{ inputVideo: "x.mp4", startTime: 0, endTime: 1 }],
        },
      }).pipe(Effect.provide(ActingUser.test))
    );

  const commitVideoIdOf = ({
    videoIdMappings,
  }: {
    videoIdMappings: ReadonlyArray<{ newVideoId: string }>;
  }) => {
    const [mapping] = videoIdMappings;
    if (!mapping) throw new Error("the Commit copied no Video");
    return mapping.newVideoId;
  };

  it("a guarded handler write after a Commit lands in the Draft, and the Commit keeps what it had", async () => {
    const { video, commit, clipCountForVideo } = await setup();
    const commitVideoId = commitVideoIdOf(await commit());
    const before = await clipCountForVideo(video.id);

    const exit = await appendTo(video.id);

    expect(failureTagOfExit(exit)).toBe("no-error");
    expect(await clipCountForVideo(video.id)).toBe(before + 1);
    expect(await clipCountForVideo(commitVideoId)).toBe(before);
  });

  it("a guarded handler write to a Commit's Video fails with NotDraftError and inserts nothing", async () => {
    const { commit, clipCountForVideo } = await setup();
    const commitVideoId = commitVideoIdOf(await commit());
    const before = await clipCountForVideo(commitVideoId);

    const exit = await appendTo(commitVideoId);

    expect(failureTagOfExit(exit)).toBe("NotDraftError");
    expect(await clipCountForVideo(commitVideoId)).toBe(before);
  });

  // The same-transaction guarantee itself is structural (transactionalizeWrites
  // re-instantiates the ops factory with the transaction handle), so these two
  // assert the SQL the mechanism depends on: the version-row FOR UPDATE is
  // emitted, and on the right side of the write / the copy.
  it("the draft-guard takes FOR UPDATE on the version row before the clip insert", async () => {
    const { video } = await setup();

    // A second drizzle handle over the same PGlite, with a query logger:
    // the mechanism assertion is on the emitted SQL, not on timing.
    const queries: string[] = [];
    const loggedDb = withQueryLog(client, (q) => queries.push(q.toLowerCase()));

    await Effect.runPromise(
      createClipOperations(loggedDb as any)
        .appendClips({
          videoId: video.id,
          insertionPoint: { type: "start" },
          clips: [{ inputVideo: "y.mp4", startTime: 0, endTime: 2 }],
        })
        .pipe(Effect.provide(ActingUser.test)) as Effect.Effect<
        unknown,
        never,
        never
      >
    );

    const idxLock = queries.findIndex(
      (q) => q.includes(`_commit"`) && q.includes("for update")
    );
    const idxInsert = queries.findIndex(
      (q) => q.startsWith("insert") && q.includes(`_clip"`)
    );
    expect(idxLock).toBeGreaterThanOrEqual(0);
    expect(idxInsert).toBeGreaterThan(idxLock);
  });

  it("Commit locks the version row FOR UPDATE before copying", async () => {
    const { course } = await setup();

    const queries: string[] = [];
    const loggedDb = withQueryLog(client, (q) => queries.push(q.toLowerCase()));
    const runLogged = makeRunner(loggedDb as any);

    await runLogged(
      onFixtureBranch(
        Effect.gen(function* () {
          const versionOps = yield* CommitOperationsService;
          return yield* versionOps.commitDraft({
            courseId: course.id,
            name: "v1.0.0",
            description: "First release",
          });
        })
      )
    );

    const idxLock = queries.findIndex(
      (q) => q.includes(`_commit"`) && q.includes("for update")
    );
    const idxCopyInsert = queries.findIndex(
      (q) => q.startsWith("insert") && q.includes(`_section"`)
    );
    expect(idxLock).toBeGreaterThanOrEqual(0);
    expect(idxCopyInsert).toBeGreaterThan(idxLock);
  });
});
