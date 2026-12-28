import { describe, it, expect } from "vitest";
import { Effect } from "effect";
import { eq } from "drizzle-orm";
import { CoursePublishService } from "@/services/course-publish-service";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { commits as commitsTable, videos as videosTable } from "@/db/schema";
import {
  fakeDropbox,
  receiptManifest,
  remoteBundleVideoPaths,
  setupPublishServiceTests,
  setupPublishableCourse as setup,
  testDb,
  videoUploadCount,
  landDraft,
} from "./course-publish-service-test-setup";
import { ANNOUNCE_NOTHING } from "@/packages/course-json";
import { onFixtureBranch } from "@/test-utils/fixture-branch";

setupPublishServiceTests();

type Run = Awaited<ReturnType<typeof setup>>["run"];

const commitDraft = (run: Run, courseId: string, name: string) =>
  run(landDraft(courseId, name, `${name} notes`)).then((id) => ({ id }));

const publishCommit = (run: Run, courseId: string, commitId: string) =>
  run(
    Effect.flatMap(CoursePublishService, (svc) =>
      svc.publish({
        courseId,
        commitId,
        includeTodoLessons: true,
        placeholderFloor: ANNOUNCE_NOTHING,
      })
    )
  );

const refusal = (run: Run, courseId: string, commitId: string) =>
  run(
    Effect.flatMap(CoursePublishService, (svc) =>
      svc.publish({
        courseId,
        commitId,
        includeTodoLessons: true,
        placeholderFloor: ANNOUNCE_NOTHING,
      })
    ).pipe(Effect.flip)
  );

const commitRows = async (courseId: string) =>
  (
    await testDb
      .select({
        id: commitsTable.id,
        name: commitsTable.name,
        commitState: commitsTable.commitState,
        hasChanges: commitsTable.hasChanges,
      })
      .from(commitsTable)
      .where(eq(commitsTable.repoId, courseId))
  ).sort((a, b) => a.name.localeCompare(b.name));

describe("Publish releases the Main Branch's head Commit", () => {
  it("publishes the head Commit it is given, and Commits nothing new", async () => {
    const { course, run } = await setup();
    const head = await commitDraft(run, course.id, "v1.0.0");

    const result = await publishCommit(run, course.id, head.id);

    expect(result.commitId).toBe(head.id);
    expect(receiptManifest().courseVersionId).toBe(head.id);
    const rows = await commitRows(course.id);
    expect(rows.map((row) => [row.name, row.commitState])).toEqual([
      ["v1", "draft"],
      ["v1.0.0", "published"],
    ]);
  });

  it("publishes the same Commit twice, re-uploading nothing the first landed", async () => {
    const { course, run } = await setup();
    const head = await commitDraft(run, course.id, "v1.0.0");
    await publishCommit(run, course.id, head.id);
    const uploadsAfterFirst = videoUploadCount();

    const second = await publishCommit(run, course.id, head.id);

    expect(second.commitId).toBe(head.id);
    expect(videoUploadCount()).toBe(uploadsAfterFirst);
    expect(receiptManifest().courseVersionId).toBe(head.id);
    expect(
      (await commitRows(course.id)).find((row) => row.id === head.id)
        ?.commitState
    ).toBe("published");
  });

  it("refuses a Commit that is no longer the head, and leaves it as it was", async () => {
    const { course, run } = await setup();
    const older = await commitDraft(run, course.id, "v1.0.0");
    const head = await commitDraft(run, course.id, "v1.0.1");

    const refused = await refusal(run, course.id, older.id);

    expect(refused).toMatchObject({
      _tag: "NotHeadCommitError",
      reason: "older-commit",
      commitId: older.id,
      headCommitId: head.id,
    });
    const rows = await commitRows(course.id);
    expect(rows.map((row) => [row.name, row.commitState])).toEqual([
      ["v1", "draft"],
      ["v1.0.0", "committed"],
      ["v1.0.1", "committed"],
    ]);
    expect(remoteBundleVideoPaths()).toEqual([]);
  });

  it("refuses the Draft", async () => {
    const { course, version, run } = await setup();
    await commitDraft(run, course.id, "v1.0.0");

    expect(await refusal(run, course.id, version.id)).toMatchObject({
      _tag: "NotHeadCommitError",
      reason: "draft",
      commitId: version.id,
    });
  });

  it("refuses another Course's Commit", async () => {
    const { course, dbLayer, run } = await setup();
    await commitDraft(run, course.id, "v1.0.0");
    const otherCommit = await Effect.gen(function* () {
      const courseOps = yield* CourseOperationsService;
      const versionOps = yield* CommitOperationsService;
      const other = yield* courseOps.createCourse({ name: "other-course" });
      yield* versionOps.createDraft({ repoId: other.id, name: "" });
      const { commit } = yield* onFixtureBranch(
        versionOps.commitDraft({
          courseId: other.id,
          name: "v9.0.0",
          description: "",
        })
      );
      return commit;
    }).pipe(Effect.provide(dbLayer), Effect.runPromise);

    expect(await refusal(run, course.id, otherCommit.id)).toMatchObject({
      _tag: "NotHeadCommitError",
      reason: "other-course",
      commitId: otherCommit.id,
    });
    expect(remoteBundleVideoPaths()).toEqual([]);
  });

  it("reads the head Commit's tree, not the Draft's edits made after it", async () => {
    const { course, video, run, unfilm } = await setup();
    const head = await commitDraft(run, course.id, "v1.0.0");
    await testDb
      .update(videosTable)
      .set({ title: "Edited after the Commit" })
      .where(eq(videosTable.id, video.id));
    await unfilm(video.id);

    const result = await publishCommit(run, course.id, head.id);

    expect(result.lessonCounts).toEqual({
      ships: 1,
      placeholders: 0,
      withheld: 0,
    });
    expect(remoteBundleVideoPaths()).toEqual([
      expect.stringContaining(video.relativeAssetPath),
    ]);
    expect(JSON.stringify(receiptManifest())).not.toContain(
      "Edited after the Commit"
    );
    const [draftVideo] = await testDb
      .select({ title: videosTable.title })
      .from(videosTable)
      .where(eq(videosTable.id, video.id));
    expect(draftVideo?.title).toBe("Edited after the Commit");
  });

  it("a failed Publish of an existing Commit keeps the Commit, failed", async () => {
    const { course, run } = await setup();
    const head = await commitDraft(run, course.id, "v1.0.0");
    fakeDropbox.failNextRequests({
      match: () => true,
      times: 10_000,
      status: 400,
    });

    const refused = await refusal(run, course.id, head.id);

    expect(refused._tag).toBe("PublishCommitFailedError");
    const rows = await commitRows(course.id);
    expect(rows.map((row) => [row.name, row.commitState])).toEqual([
      ["v1", "draft"],
      ["v1.0.0", "publish_failed"],
    ]);
  });
});
