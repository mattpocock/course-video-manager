/**
 * The read behind reconciling a Publish cut off mid-run (issues #1350/#1404,
 * #2825). It correlates the course's Commit with a Publish in progress (at
 * most one, by the partial unique index) against the root Dropbox
 * `course.json` receipt downloaded via the Dropbox HTTP API.
 */
import { onFixtureBranch, landOnMain } from "@/test-utils/fixture-branch";
import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { ConfigProvider, Effect, Layer } from "effect";
import { NodeContext } from "@effect/platform-node";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import {
  createFakeDropbox,
  FAKE_ACCESS_TOKEN,
} from "@/test-utils/fake-dropbox";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { LinkAuthOperationsService } from "@/services/db-link-auth-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { readInProgressPublish } from "@/services/publish-reconcile.server";
import { dropboxAuth } from "@/db/schema";
import { nowMs, toDate } from "@/packages/clock";
import { ActingUser } from "@cvm/core/services/acting-user";

let testDb: TestDb;
let fakeDropbox: ReturnType<typeof createFakeDropbox>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
});

afterEach(() => {
  fakeDropbox?.cleanup();
});

const COURSE_NAME = "recovery-course";
const DROPBOX_REMOTE_PATH = "/Courses";

const setup = async () => {
  await truncateAllTables(testDb);

  fakeDropbox = createFakeDropbox();
  fakeDropbox.install();

  // Seed Dropbox auth.
  await testDb.insert(dropboxAuth).values({
    accessToken: FAKE_ACCESS_TOKEN,
    refreshToken: "fake-refresh-token",
    expiresAt: toDate(nowMs() + 3600 * 1000),
  });

  const drizzleLayer = Layer.succeed(DrizzleService, testDb as any);
  const dbLayer = Layer.mergeAll(
    CourseOperationsService.Default,
    CommitOperationsService.Default,
    LessonSectionOperationsService.Default,
    LinkAuthOperationsService.Default
  ).pipe(
    Layer.provide(drizzleLayer),
    Layer.merge(NodeContext.layer),
    Layer.merge(ActingUser.test)
  );

  const run = <A, E>(effect: Effect.Effect<A, E, any>) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provide(dbLayer),
        Effect.withConfigProvider(
          ConfigProvider.fromMap(
            new Map([["DROPBOX_REMOTE_PATH", DROPBOX_REMOTE_PATH]])
          )
        )
      ) as Effect.Effect<A, E, never>
    ) as Promise<A>;

  const seeded = await run(
    Effect.gen(function* () {
      const courseOps = yield* CourseOperationsService;
      const versionOps = yield* CommitOperationsService;
      const course = yield* courseOps.createCourse({ name: COURSE_NAME });
      const version = yield* versionOps.createDraft({
        repoId: course.id,
        name: "",
      });
      return { course, version };
    })
  );

  const commitAndStartPublish = () =>
    run(
      Effect.gen(function* () {
        const versionOps = yield* CommitOperationsService;
        const { commit } = yield* onFixtureBranch(
          versionOps.commitDraft({
            courseId: seeded.course.id,
            name: "v1.0.0",
            description: "First release",
          })
        );
        yield* Effect.promise(() =>
          landOnMain(testDb, seeded.course.id, commit.id)
        );
        yield* versionOps.startPublish({
          courseId: commit.repoId,
          commitId: commit.id,
        });
        return commit.id;
      })
    );

  const classify = () =>
    run(
      readInProgressPublish({
        courseId: seeded.course.id,
        courseName: COURSE_NAME,
      })
    );

  const writeReceipt = (contents: string) => {
    fakeDropbox.store(
      `${DROPBOX_REMOTE_PATH}/${COURSE_NAME}/course.json`,
      Buffer.from(contents, "utf-8")
    );
  };

  return { ...seeded, run, commitAndStartPublish, classify, writeReceipt };
};

describe("readInProgressPublish (#1404, #2825)", () => {
  it("returns null when the course has no Publish in progress", async () => {
    const { classify } = await setup();
    expect(await classify()).toBeNull();
  });

  it("classifies a Publish in progress with no receipt as provably absent", async () => {
    const { commitAndStartPublish, classify } = await setup();
    const commitId = await commitAndStartPublish();
    expect(await classify()).toEqual({
      commitId,
      commitName: "v1.0.0",
      receiptState: "absent",
    });
  });

  it("classifies a Publish in progress whose receipt names it as landed", async () => {
    const { commitAndStartPublish, classify, writeReceipt } = await setup();
    const commitId = await commitAndStartPublish();
    writeReceipt(JSON.stringify({ courseVersionId: commitId }));
    expect(await classify()).toEqual({
      commitId,
      commitName: "v1.0.0",
      receiptState: "landed",
    });
  });

  it("a receipt naming an earlier version is absent for this Publish", async () => {
    const { commitAndStartPublish, classify, writeReceipt } = await setup();
    await commitAndStartPublish();
    writeReceipt(JSON.stringify({ courseVersionId: "some-older-id" }));
    expect((await classify())?.receiptState).toBe("absent");
  });

  it("an unparseable receipt refuses to classify (unreadable)", async () => {
    const { commitAndStartPublish, classify, writeReceipt } = await setup();
    await commitAndStartPublish();
    writeReceipt("{ not json");
    expect((await classify())?.receiptState).toBe("unreadable");
  });

  it("no Dropbox auth refuses to classify (unreadable)", async () => {
    const { commitAndStartPublish, run, course } = await setup();
    await commitAndStartPublish();
    // Delete the auth row so getValidDropboxAccessToken fails.
    await testDb.delete(dropboxAuth);
    const result = await run(
      readInProgressPublish({
        courseId: course.id,
        courseName: COURSE_NAME,
      })
    );
    expect(result?.receiptState).toBe("unreadable");
  });
});
