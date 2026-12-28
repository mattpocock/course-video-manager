/**
 * Reconciling a Publish cut off mid-run (#2825): `cvm course publish
 * reconcile` and the publish page's banner. The `course.json` receipt is read
 * from the in-memory Dropbox fake: naming the Commit lands it, absent fails
 * it, unreadable leaves it in progress.
 */
import { onFixtureBranch, landOnMain } from "@/test-utils/fixture-branch";
import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { ConfigProvider, Effect, Either, Layer } from "effect";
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
import { LinkAuthOperationsService } from "@/services/db-link-auth-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { JobOperationsService } from "@cvm/core/services/db-job-operations.server";
import { reconcilePublish } from "@/services/publish-reconcile.server";
import { publishStatusOf } from "@cvm/core/services/commit";
import { dropboxAuth } from "@/db/schema";
import { nowMs, toDate } from "@/packages/clock";
import { ActingUser } from "@cvm/core/services/acting-user";

let testDb: TestDb;
let fakeDropbox: ReturnType<typeof createFakeDropbox>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

afterEach(() => {
  fakeDropbox?.cleanup();
});

const COURSE_NAME = "reconcile-course";
const DROPBOX_REMOTE_PATH = "/Courses";

const setup = async () => {
  await truncateAllTables(testDb);
  fakeDropbox = createFakeDropbox();
  fakeDropbox.install();
  await testDb.insert(dropboxAuth).values({
    accessToken: FAKE_ACCESS_TOKEN,
    refreshToken: "fake-refresh-token",
    expiresAt: toDate(nowMs() + 3600 * 1000),
  });

  const dbLayer = Layer.mergeAll(
    CourseOperationsService.Default,
    CommitOperationsService.Default,
    LinkAuthOperationsService.Default,
    JobOperationsService.Default
  ).pipe(
    Layer.provide(Layer.succeed(DrizzleService, testDb as any)),
    Layer.merge(NodeContext.layer)
  );

  const run = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      Layer.Layer.Success<typeof dbLayer> | ActingUser
    >
  ) =>
    Effect.runPromise(
      Effect.either(effect).pipe(
        Effect.provide(Layer.merge(dbLayer, ActingUser.test)),
        Effect.withConfigProvider(
          ConfigProvider.fromMap(
            new Map([["DROPBOX_REMOTE_PATH", DROPBOX_REMOTE_PATH]])
          )
        )
      )
    );

  const seeded = await Effect.runPromise(
    Effect.gen(function* () {
      const course = yield* (yield* CourseOperationsService).createCourse({
        name: COURSE_NAME,
      });
      const version = yield* (yield* CommitOperationsService).createDraft({
        repoId: course.id,
        name: "",
      });
      return { course, version };
    }).pipe(Effect.provide(Layer.merge(dbLayer, ActingUser.test)))
  );

  const commitAndStartPublish = () =>
    run(
      Effect.gen(function* () {
        const ops = yield* CommitOperationsService;
        const { commit } = yield* onFixtureBranch(
          ops.commitDraft({
            courseId: seeded.course.id,
            name: "v1.0.0",
            description: "First release",
          })
        );
        yield* Effect.promise(() =>
          landOnMain(testDb, seeded.course.id, commit.id)
        );
        yield* ops.startPublish({
          courseId: commit.repoId,
          commitId: commit.id,
        });
        return commit.id;
      })
    ).then((r) => {
      if (r._tag === "Left") throw r.left;
      return r.right;
    });

  const reconcile = () => run(reconcilePublish({ courseId: seeded.course.id }));

  const inProgress = () =>
    run(
      Effect.flatMap(CommitOperationsService, (ops) =>
        ops.getPublishInProgress(seeded.course.id)
      )
    ).then(Either.getOrThrow);

  const publishStatus = (commitId: string) =>
    run(
      Effect.flatMap(CommitOperationsService, (ops) =>
        ops.getCommitById(commitId)
      )
    ).then((r) => {
      if (r._tag === "Left") throw r.left;
      return publishStatusOf(r.right);
    });

  const startPublish = (commitId: string) =>
    run(
      Effect.flatMap(CommitOperationsService, (ops) =>
        ops.startPublish({ courseId: seeded.course.id, commitId })
      )
    );

  const enqueuePublish = (
    status: "queued" | "running" | "interrupted",
    params: { commitId?: string } = {}
  ) =>
    run(
      Effect.gen(function* () {
        const ops = yield* JobOperationsService;
        const job = yield* ops.enqueueJob({
          id: null,
          kind: "publish",
          title: COURSE_NAME,
          lane: "publish",
          params,
          maxAttempts: 1,
          dependsOn: null,
          subject: { type: "course", id: seeded.course.id },
        });
        if (status === "queued") return;
        yield* ops.claimNextJob({
          lane: "publish",
          holder: "a-sidecar",
          leaseMs: 60_000,
        });
        if (status === "interrupted") {
          yield* ops.failJobAttempt({
            jobId: job.id,
            holder: "a-sidecar",
            failure: { tag: "JobInterrupted", message: "stopped", cause: "" },
            interrupted: true,
            mayRetry: false,
            resumable: false,
          });
        }
      })
    ).then((r) => {
      if (r._tag === "Left") throw r.left;
    });

  const writeReceipt = (versionId: string) =>
    fakeDropbox.store(
      `${DROPBOX_REMOTE_PATH}/${COURSE_NAME}/course.json`,
      Buffer.from(JSON.stringify({ courseVersionId: versionId }), "utf-8")
    );

  return {
    ...seeded,
    publishStatus,
    startPublish,
    commitAndStartPublish,
    reconcile,
    inProgress,
    enqueuePublish,
    writeReceipt,
  };
};

describe("reconcilePublish", () => {
  it("fails a Publish whose receipt is absent, keeps its Commit, and lets it be Published again", async () => {
    const { commitAndStartPublish, reconcile, publishStatus, startPublish } =
      await setup();
    const commitId = await commitAndStartPublish();

    expect(await reconcile()).toMatchObject({
      _tag: "Right",
      right: {
        commitId,
        name: "v1.0.0",
        publishStatus: "failed",
      },
    });
    expect(await publishStatus(commitId)).toBe("failed");
    expect((await startPublish(commitId))._tag).toBe("Right");
  });

  it("lands a Publish whose receipt names its Commit", async () => {
    const { commitAndStartPublish, reconcile, publishStatus, writeReceipt } =
      await setup();
    const commitId = await commitAndStartPublish();
    writeReceipt(commitId);

    expect(await reconcile()).toMatchObject({
      _tag: "Right",
      right: {
        commitId,
        name: "v1.0.0",
        publishStatus: "landed",
      },
    });
    expect(await publishStatus(commitId)).toBe("landed");
  });

  it("fails a Publish whose receipt names another Commit", async () => {
    const { commitAndStartPublish, reconcile, writeReceipt } = await setup();
    await commitAndStartPublish();
    writeReceipt("some-older-commit");

    expect(await reconcile()).toMatchObject({
      _tag: "Right",
      right: {
        publishStatus: "failed",
      },
    });
  });

  it("leaves it in progress, with a message, when the receipt cannot be read", async () => {
    const { commitAndStartPublish, reconcile, publishStatus } = await setup();
    const commitId = await commitAndStartPublish();
    await testDb.delete(dropboxAuth);

    const refused = await reconcile();
    expect(refused).toMatchObject({
      _tag: "Left",
      left: {
        _tag: "PublishReconcileRefusedError",
        reason: "receipt-unreadable",
      },
    });
    expect(Either.isLeft(refused) && refused.left.message).toContain(
      "left in progress"
    );
    expect(await publishStatus(commitId)).toBe("in_progress");
  });

  it("reconciles one whose Publish Job was interrupted", async () => {
    const { commitAndStartPublish, reconcile, enqueuePublish, inProgress } =
      await setup();
    const commitId = await commitAndStartPublish();
    await enqueuePublish("interrupted", { commitId });

    expect(await reconcile()).toMatchObject({
      _tag: "Right",
      right: {
        publishStatus: "failed",
      },
    });
    expect(await inProgress()).toBeUndefined();
  });

  it.each(["queued", "running"] as const)(
    "refuses while this course's Publish is %s",
    async (status) => {
      const { commitAndStartPublish, reconcile, inProgress, enqueuePublish } =
        await setup();
      await commitAndStartPublish();
      await enqueuePublish(status);
      expect(await reconcile()).toMatchObject({
        _tag: "Left",
        left: {
          _tag: "PublishReconcileRefusedError",
          reason: "publish-in-flight",
        },
      });
      expect(await inProgress()).toBeDefined();
    }
  );

  it("says so when no Publish is in progress", async () => {
    const { reconcile } = await setup();
    expect(await reconcile()).toMatchObject({
      _tag: "Left",
      left: { _tag: "NotFoundError" },
    });
  });
});
