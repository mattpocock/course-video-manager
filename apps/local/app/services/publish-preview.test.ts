import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { onFixtureBranch, landOnMain } from "@/test-utils/fixture-branch";
import { ConfigProvider, Effect, Layer } from "effect";
import { NodeContext } from "@effect/platform-node";
import { eq } from "drizzle-orm";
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
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { LinkAuthOperationsService } from "@/services/db-link-auth-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { previewRelease } from "@/services/publish-preview.server";
import { dropboxAuth, lessons } from "@/db/schema";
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

const COURSE_NAME = "preview-course";

const firstOf = <T>(rows: ReadonlyArray<T>): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row");
  return row;
};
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
    ActingUser.test,
    CourseOperationsService.Default,
    CommitOperationsService.Default,
    LessonSectionOperationsService.Default,
    VideoOperationsService.Default,
    ClipOperationsService.Default,
    LinkAuthOperationsService.Default,
    BranchOperationsService.Default
  ).pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb))),
    Layer.merge(NodeContext.layer)
  );

  const run = <A, E>(
    effect: Effect.Effect<A, E, Layer.Layer.Success<typeof dbLayer>>
  ) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provide(dbLayer),
        Effect.withConfigProvider(
          ConfigProvider.fromMap(
            new Map([["DROPBOX_REMOTE_PATH", DROPBOX_REMOTE_PATH]])
          )
        )
      )
    );

  const seeded = await run(
    Effect.gen(function* () {
      const course = yield* (yield* CourseOperationsService).createCourse({
        name: COURSE_NAME,
      });
      const draft = yield* (yield* CommitOperationsService).createDraft({
        repoId: course.id,
        name: "",
      });
      const lsOps = yield* LessonSectionOperationsService;
      const sections = yield* lsOps.createSections({
        commitId: draft.id,
        sections: [{ sectionPathWithNumber: "01-intro", sectionNumber: 1 }],
      });
      const [welcome, setupLesson] = yield* lsOps.createLessons(
        firstOf(sections).id,
        [
          { lessonPathWithNumber: "01.01-welcome", lessonNumber: 1 },
          { lessonPathWithNumber: "01.02-setup", lessonNumber: 2 },
        ]
      );
      if (!welcome || !setupLesson) throw new Error("lessons not created");
      for (const lesson of [welcome, setupLesson]) {
        const video = yield* (yield* VideoOperationsService).createVideo(
          lesson.id,
          { title: "Problem", originalFootagePath: "/tmp/footage.mp4" }
        );
        yield* (yield* ClipOperationsService).createClip({
          videoId: video.id,
          videoFilename: "/footage/recording.mp4",
          sourceStartTime: 0,
          sourceEndTime: 10,
          text: "Hello world",
          transcriptWords: [],
          beforeItemId: null,
        });
      }
      return { course, welcome, setupLesson };
    })
  );
  const courseId = seeded.course.id;

  const commit = (name: string) =>
    run(
      Effect.flatMap(CommitOperationsService, (ops) =>
        onFixtureBranch(ops.commitDraft({ courseId, message: name }))
      )
    ).then(async ({ commit }) => {
      await landOnMain(testDb, courseId, commit.id);
      return commit.id;
    });

  const land = (commitId: string) =>
    run(
      Effect.gen(function* () {
        const ops = yield* CommitOperationsService;
        yield* ops.startPublish({ courseId, commitId });
        yield* ops.landPublish(commitId);
      })
    );

  const editDraftLesson = (
    lessonId: string,
    change: Partial<typeof lessons.$inferInsert>
  ) => testDb.update(lessons).set(change).where(eq(lessons.id, lessonId));

  const writeReceipt = (contents: string) =>
    fakeDropbox.store(
      `${DROPBOX_REMOTE_PATH}/${COURSE_NAME}/course.json`,
      Buffer.from(contents, "utf-8")
    );

  const preview = () =>
    run(previewRelease({ courseId, courseName: COURSE_NAME }));

  const landV1RenameInV2MarkReadyInV3 = async (
    opts: { landV2?: boolean } = {}
  ) => {
    const v1 = await commit("v1");
    await land(v1);
    await editDraftLesson(seeded.welcome.id, { title: "hello-world" });
    const v2 = await commit("v2");
    if (opts.landV2) await land(v2);
    await editDraftLesson(seeded.setupLesson.id, { authoringStatus: "done" });
    const v3 = await commit("v3");
    return { v1, v2, v3 };
  };

  const revert = (commitId: string) =>
    run(
      Effect.flatMap(CommitOperationsService, (ops) =>
        ops.revertCommit(commitId)
      )
    );

  return {
    ...seeded,
    commit,
    revert,
    writeReceipt,
    preview,
    landV1RenameInV2MarkReadyInV3,
  };
};

describe("previewRelease", () => {
  it("has nothing to preview before the first Commit", async () => {
    const { preview } = await setup();
    expect(await preview()).toBeNull();
  });

  it("diffs the head against the Commit the receipt names, several Commits back", async () => {
    const { landV1RenameInV2MarkReadyInV3, writeReceipt, preview } =
      await setup();
    const { v1, v3 } = await landV1RenameInV2MarkReadyInV3();
    writeReceipt(JSON.stringify({ courseVersionId: v1 }));

    const result = await preview();

    expect(result).toMatchObject({
      headCommitId: v3,
      live: { id: v1, name: "v1" },
    });
    expect(result?.changelog).toContain(
      `Compared with v1 (${v1.slice(0, 7)}), the live Commit.`
    );
    expect(result?.changelog).toContain("#### Renamed");
    expect(result?.changelog).toContain("hello-world");
    expect(result?.changelog).toContain("#### Marked Ready");
  });

  it("follows the receipt over the newest landed Commit", async () => {
    const { landV1RenameInV2MarkReadyInV3, writeReceipt, preview } =
      await setup();
    const { v1 } = await landV1RenameInV2MarkReadyInV3({ landV2: true });
    writeReceipt(JSON.stringify({ courseVersionId: v1 }));

    expect((await preview())?.live).toEqual({ id: v1, name: "v1" });
  });

  it("falls back to the newest landed Commit when the receipt can't be read", async () => {
    const { landV1RenameInV2MarkReadyInV3, writeReceipt, preview } =
      await setup();
    const { v1 } = await landV1RenameInV2MarkReadyInV3();
    writeReceipt("{ not json");

    const result = await preview();

    expect(result?.live).toEqual({ id: v1, name: "v1" });
    expect(result?.changelog).toContain("#### Renamed");
  });

  it("is the first release when nothing has landed and no receipt names a Commit", async () => {
    const { commit, preview } = await setup();
    const v1 = await commit("v1");

    const result = await preview();

    expect(result).toMatchObject({ headCommitId: v1, live: null });
    expect(result?.changelog).toContain(
      "Nothing is live yet: this is the first release."
    );
  });

  it("previews main's head, not a newer Commit on a revert Branch", async () => {
    const { landV1RenameInV2MarkReadyInV3, revert, preview } = await setup();
    const { v3 } = await landV1RenameInV2MarkReadyInV3();
    await revert(v3);

    expect(await preview()).toMatchObject({ headCommitId: v3 });
  });
});
