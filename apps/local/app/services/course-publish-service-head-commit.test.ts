import { describe, it, expect } from "vitest";
import { Effect } from "effect";
import { sql, eq } from "drizzle-orm";
import { CoursePublishService } from "@/services/course-publish-service";
import { VersionOperationsService } from "@/services/db-version-operations.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import {
  courseVersions as courseVersionsTable,
  videos as videosTable,
} from "@/db/schema";
import {
  fakeDropbox,
  receiptManifest,
  remoteBundleVideoPaths,
  setupPublishServiceTests,
  setupPublishableCourse as setup,
  testDb,
  videoUploadCount,
} from "./course-publish-service-test-setup";
import { ANNOUNCE_NOTHING } from "@/packages/course-json";

setupPublishServiceTests();

type Run = Awaited<ReturnType<typeof setup>>["run"];

const commitDraft = (run: Run, courseId: string, name: string) =>
  run(
    Effect.flatMap(VersionOperationsService, (ops) =>
      ops.commitDraft({ courseId, name, description: `${name} notes` })
    )
  ).then(({ commit }) => commit);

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
        id: courseVersionsTable.id,
        name: courseVersionsTable.name,
        commitState: courseVersionsTable.commitState,
        hasChanges: courseVersionsTable.hasChanges,
      })
      .from(courseVersionsTable)
      .where(eq(courseVersionsTable.repoId, courseId))
  ).sort((a, b) => a.name.localeCompare(b.name));

describe("Publish releases the Main Branch's head Commit", () => {
  it("publishes the head Commit it is given, and Commits nothing new", async () => {
    const { course, version, run } = await setup();
    const head = await commitDraft(run, course.id, "v1.0.0");

    const result = await publishCommit(run, course.id, head.id);

    expect(result.publishedVersionId).toBe(head.id);
    expect(result.newDraftVersionId).toBe(version.id);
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

    expect(second.publishedVersionId).toBe(head.id);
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
      const versionOps = yield* VersionOperationsService;
      const other = yield* courseOps.createCourse({ name: "other-course" });
      yield* versionOps.createCourseVersion({ repoId: other.id, name: "" });
      const { commit } = yield* versionOps.commitDraft({
        courseId: other.id,
        name: "v9.0.0",
        description: "",
      });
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
    const { course, version, video, run, unfilm } = await setup();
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
    expect(version.id).toBe(result.newDraftVersionId);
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

describe("Commit and Publish, when the start of the release fails", () => {
  it("leaves no Commit behind, the Draft untouched, and the name free", async () => {
    const { course, version, section, run } = await setup();
    await testDb
      .update(courseVersionsTable)
      .set({ hasChanges: true })
      .where(eq(courseVersionsTable.id, version.id));
    await testDb.execute(sql`
      create or replace function refuse_publish_start() returns trigger as $$
      begin
        raise exception 'injected: the Publish could not start';
      end;
      $$ language plpgsql;
    `);
    await testDb.execute(sql`
      create trigger refuse_publish_start
      before update on ${courseVersionsTable}
      for each row when (new.commit_state = 'pending')
      execute function refuse_publish_start();
    `);
    const publishNamed = (name: string) =>
      run(
        Effect.flatMap(CoursePublishService, (svc) =>
          svc.publish({
            courseId: course.id,
            versionName: name,
            versionDescription: "First release",
            includeTodoLessons: true,
            placeholderFloor: ANNOUNCE_NOTHING,
          })
        ).pipe(Effect.either)
      );

    try {
      const failed = await publishNamed("v1.0.0");
      expect(failed._tag).toBe("Left");
      expect(await commitRows(course.id)).toEqual([
        { id: version.id, name: "v1", commitState: "draft", hasChanges: true },
      ]);
      expect(section.repoVersionId).toBe(version.id);
    } finally {
      await testDb.execute(
        sql`drop trigger if exists refuse_publish_start on ${courseVersionsTable}`
      );
      await testDb.execute(sql`drop function if exists refuse_publish_start`);
    }

    const retried = await publishNamed("v1.0.0");
    expect(retried._tag).toBe("Right");
    expect(
      (await commitRows(course.id)).map((row) => [row.name, row.commitState])
    ).toEqual([
      ["v1", "draft"],
      ["v1.0.0", "published"],
    ]);
  });

  it("a Commit and Publish that does not land keeps its Commit, failed, and the Draft where it was", async () => {
    const { course, version, run } = await setup();
    await testDb
      .update(courseVersionsTable)
      .set({ hasChanges: true })
      .where(eq(courseVersionsTable.id, version.id));
    fakeDropbox.failNextRequests({
      match: () => true,
      times: 10_000,
      status: 400,
    });

    const failed = await run(
      Effect.flatMap(CoursePublishService, (svc) =>
        svc.publish({
          courseId: course.id,
          versionName: "v1.0.0",
          versionDescription: "First release",
          includeTodoLessons: true,
          placeholderFloor: ANNOUNCE_NOTHING,
        })
      ).pipe(Effect.flip)
    );

    expect(failed._tag).toBe("PublishCommitFailedError");
    expect(
      (await commitRows(course.id)).map((row) => ({
        name: row.name,
        commitState: row.commitState,
        hasChanges: row.hasChanges,
      }))
    ).toEqual([
      { name: "v1", commitState: "draft", hasChanges: false },
      { name: "v1.0.0", commitState: "publish_failed", hasChanges: false },
    ]);
    expect((await commitRows(course.id))[0]?.id).toBe(version.id);
  });
});
