import { describe, expect, it } from "vitest";
import { Effect, Exit } from "effect";
import { and, eq } from "drizzle-orm";
import * as schema from "../db/schema.js";
import { branchBarOfCourse, branchBarOfVideo } from "./branch-bar.server.js";
import { createBranchOperations } from "./db-branch-operations.server.js";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { LessonSectionOperationsService } from "./db-lesson-section-operations.server.js";
import { TargetBranch } from "./target-branch.js";
import { FIXTURE_BRANCH } from "../test-utils/fixture-branch.js";
import {
  commit,
  only,
  run,
  runExit,
  seedCourse,
  testDb,
  useRevertTestDb,
} from "./commit-revert-test-harness.js";

useRevertTestDb();

const createBranch = (courseId: string, name: string) =>
  run(createBranchOperations(testDb).createBranch(courseId, name));

const draftOf = async (branchId: string) =>
  only(
    await testDb
      .select({ id: schema.commits.id })
      .from(schema.commits)
      .where(
        and(
          eq(schema.commits.branchId, branchId),
          eq(schema.commits.commitState, "draft")
        )
      )
  ).id;

const videoIn = async (versionId: string, lineageId: string) =>
  only(
    await testDb
      .select({ id: schema.videos.id })
      .from(schema.videos)
      .innerJoin(schema.lessons, eq(schema.lessons.id, schema.videos.lessonId))
      .innerJoin(
        schema.sections,
        eq(schema.sections.id, schema.lessons.sectionId)
      )
      .where(
        and(
          eq(schema.sections.commitId, versionId),
          eq(schema.videos.lineageId, lineageId)
        )
      )
  ).id;

const renameVideo = (videoId: string, title: string) =>
  testDb
    .update(schema.videos)
    .set({ title })
    .where(eq(schema.videos.id, videoId));

const courseBar = (courseId: string, param: string | null) =>
  run(branchBarOfCourse(testDb, courseId, param));

const videoBar = (videoId: string) => run(branchBarOfVideo(testDb, videoId));

const seedWithBranch = async () => {
  const seed = await seedCourse();
  const v1 = await commit(seed.course.id, "v1");
  const branch = await createBranch(seed.course.id, "rework");
  const reworkDraft = await draftOf(branch.id);
  return { ...seed, v1, branch, reworkDraft };
};

describe("the Branch Bar of a Course page", () => {
  it("names the Branch and counts its uncommitted changes; an edit raises the count", async () => {
    const seed = await seedWithBranch();
    const before = await courseBar(seed.course.id, "rework");
    expect(before).toMatchObject({
      courseName: "Course",
      branch: "rework",
      readOnly: false,
      uncommittedChanges: 0,
    });

    await renameVideo(
      await videoIn(seed.reworkDraft, seed.untouched.lineageId),
      "welcome, reworked"
    );

    expect((await courseBar(seed.course.id, "rework")).uncommittedChanges).toBe(
      1
    );
    expect(
      (await courseBar(seed.course.id, null)).uncommittedChanges
    ).toBeNull();
  });

  it("offers Rename on a Branch its viewer owns, never on main", async () => {
    const seed = await seedWithBranch();
    expect((await courseBar(seed.course.id, "rework")).canRename).toBe(true);
    expect((await courseBar(seed.course.id, null)).canRename).toBe(false);
    expect((await courseBar(seed.course.id, "main")).canRename).toBe(false);
  });

  it("with no parameter shows main's head Commit read-only, with no count, whatever another Branch's Draft holds", async () => {
    const seed = await seedWithBranch();
    await renameVideo(seed.untouched.id, "renamed on another Branch's Draft");
    const bar = await courseBar(seed.course.id, null);
    expect(bar).toMatchObject({
      param: null,
      branch: "main",
      readOnly: true,
      uncommittedChanges: null,
    });
    expect(bar.options).toEqual([
      { param: null, label: "main", current: true },
      { param: FIXTURE_BRANCH, label: FIXTURE_BRANCH, current: false },
      { param: "rework", label: "rework", current: false },
    ]);
    expect(
      (await courseBar(seed.course.id, FIXTURE_BRANCH)).uncommittedChanges
    ).toBe(1);
  });

  it("with branch=main shows main's head Commit read-only, with no count", async () => {
    const seed = await seedWithBranch();
    const bar = await courseBar(seed.course.id, "main");
    expect(bar).toMatchObject({
      param: "main",
      branch: "main",
      readOnly: true,
      uncommittedChanges: null,
    });
    expect(bar.options).toEqual([
      { param: null, label: "main", current: true },
      { param: FIXTURE_BRANCH, label: FIXTURE_BRANCH, current: false },
      { param: "rework", label: "rework", current: false },
    ]);
  });

  it("names the head Commit of the Branch it shows by short id and summary", async () => {
    const seed = await seedWithBranch();
    const head = { shortId: seed.v1.id.slice(0, 7), summary: "v1" };

    expect((await courseBar(seed.course.id, null)).head).toEqual(head);
    expect((await courseBar(seed.course.id, "rework")).head).toEqual(head);
    expect(head.shortId).toHaveLength(7);
  });

  it("refuses a Branch the Course doesn't have open", async () => {
    const seed = await seedWithBranch();
    const exit = await runExit(branchBarOfCourse(testDb, seed.course.id, "x"));
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain(
      "BranchRefusedError"
    );
  });
});

describe("the Branch Bar's Change Request", () => {
  const onRework = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, TargetBranch, TargetBranch.named("rework"));
  const commitRework = (courseId: string, name: string) =>
    run(
      onRework(
        Effect.flatMap(CommitOperationsService, (svc) =>
          svc.commitDraft({ courseId, message: name })
        )
      )
    );
  const ops = () => createBranchOperations(testDb);

  it("counts the Commits ahead of main, and has no Change Request until one is opened", async () => {
    const seed = await seedWithBranch();
    expect(await courseBar(seed.course.id, "rework")).toMatchObject({
      commitsAhead: 0,
      changeRequest: null,
    });

    await renameVideo(
      await videoIn(seed.reworkDraft, seed.untouched.lineageId),
      "welcome, reworked"
    );
    await commitRework(seed.course.id, "rework it");

    expect(await courseBar(seed.course.id, "rework")).toMatchObject({
      commitsAhead: 1,
      changeRequest: null,
    });
    expect(await courseBar(seed.course.id, null)).toMatchObject({
      commitsAhead: null,
      changeRequest: null,
    });
  });

  it("links the Branch's open Change Request, and drops it once it is closed", async () => {
    const seed = await seedWithBranch();
    await renameVideo(
      await videoIn(seed.reworkDraft, seed.untouched.lineageId),
      "welcome, reworked"
    );
    await commitRework(seed.course.id, "rework it");
    const cr = await run(
      onRework(ops().openChangeRequest(seed.course.id, "Rework the intro", ""))
    );

    expect((await courseBar(seed.course.id, "rework")).changeRequest).toEqual({
      id: cr.id,
      title: "Rework the intro",
      state: "open",
    });

    await run(ops().closeChangeRequest(cr.id));
    expect(
      (await courseBar(seed.course.id, "rework")).changeRequest
    ).toBeNull();
  });
});

describe("the Branch Bar's Commit", () => {
  const conflictOn = (
    branchId: string,
    mergedCommitId: string,
    resolution: "ours" | null
  ) =>
    testDb.insert(schema.conflicts).values({
      branchId,
      rule: "field",
      entityKind: "video",
      lineageId: `lineage-${resolution ?? "open"}`,
      label: 'Video "welcome"',
      field: "title",
      mergedCommitId,
      resolution,
    });

  it("lists the uncommitted changes it would Commit", async () => {
    const seed = await seedWithBranch();
    expect((await courseBar(seed.course.id, "rework")).uncommitted).toEqual([]);

    await renameVideo(
      await videoIn(seed.reworkDraft, seed.untouched.lineageId),
      "welcome, reworked"
    );

    const bar = await courseBar(seed.course.id, "rework");
    expect(bar.uncommitted).toHaveLength(1);
    expect(bar.uncommitted[0]).toContain("welcome, reworked");
  });

  it("counts the Branch's unresolved Conflicts, which block it", async () => {
    const seed = await seedWithBranch();
    expect(
      (await courseBar(seed.course.id, "rework")).unresolvedConflicts
    ).toBe(0);

    await conflictOn(seed.branch.id, seed.v1.id, null);
    await conflictOn(seed.branch.id, seed.v1.id, "ours");

    expect(
      (await courseBar(seed.course.id, "rework")).unresolvedConflicts
    ).toBe(1);
    expect(
      (await courseBar(seed.course.id, null)).unresolvedConflicts
    ).toBeNull();
  });

  it("is offered to whoever may edit the Branch, never on main", async () => {
    const seed = await seedWithBranch();
    expect((await courseBar(seed.course.id, "rework")).canCommit).toBe(true);
    expect((await courseBar(seed.course.id, null)).canCommit).toBe(false);
    expect((await courseBar(seed.course.id, "main")).canCommit).toBe(false);
  });
});

describe("the Branch Bar of a Video page", () => {
  it("reads the Branch from the Video's row and finds the same Video on each option by Lineage", async () => {
    const seed = await seedWithBranch();
    const onRework = await videoIn(seed.reworkDraft, seed.untouched.lineageId);
    const onHead = await videoIn(seed.v1.id, seed.untouched.lineageId);

    const bar = await videoBar(onRework);

    expect(bar).toMatchObject({
      courseId: seed.course.id,
      param: "rework",
      branch: "rework",
      readOnly: false,
      uncommittedChanges: 0,
    });
    expect(bar?.options).toEqual([
      { param: null, label: "main", current: false, videoId: onHead },
      {
        param: FIXTURE_BRANCH,
        label: FIXTURE_BRANCH,
        current: false,
        videoId: seed.untouched.id,
      },
      { param: "rework", label: "rework", current: true, videoId: onRework },
    ]);
  });

  it("a Video of main's head Commit is main, read-only", async () => {
    const seed = await seedWithBranch();
    const onHead = await videoIn(seed.v1.id, seed.untouched.lineageId);
    expect(await videoBar(onHead)).toMatchObject({
      param: null,
      branch: "main",
      readOnly: true,
      uncommittedChanges: null,
    });
  });

  it("a Video only one Branch has finds no row on the others", async () => {
    const seed = await seedWithBranch();
    const lesson = only(
      await testDb
        .select({ id: schema.lessons.id })
        .from(schema.lessons)
        .innerJoin(
          schema.sections,
          eq(schema.sections.id, schema.lessons.sectionId)
        )
        .where(
          and(
            eq(schema.sections.commitId, seed.reworkDraft),
            eq(schema.lessons.lineageId, seed.kept.lineageId)
          )
        )
    );
    const added = only(
      await testDb
        .insert(schema.videos)
        .values({
          lessonId: lesson.id,
          title: "only on rework",
          originalFootagePath: "/f",
        })
        .returning()
    );

    const bar = await videoBar(added.id);

    expect(bar?.options.map((o) => [o.param, o.videoId])).toEqual([
      [null, null],
      [FIXTURE_BRANCH, null],
      ["rework", added.id],
    ]);
  });

  it("is null for a Video outside any Course", async () => {
    const standalone = only(
      await testDb
        .insert(schema.videos)
        .values({ title: "standalone", originalFootagePath: "/f" })
        .returning()
    );
    expect(await videoBar(standalone.id)).toBeNull();
  });
});

describe("two tabs on two Branches", () => {
  const lessonIn = async (versionId: string, lineageId: string) =>
    only(
      await testDb
        .select({ id: schema.lessons.id, title: schema.lessons.title })
        .from(schema.lessons)
        .innerJoin(
          schema.sections,
          eq(schema.sections.id, schema.lessons.sectionId)
        )
        .where(
          and(
            eq(schema.sections.commitId, versionId),
            eq(schema.lessons.lineageId, lineageId)
          )
        )
    );

  const renameOn = (branch: string, lessonId: string, title: string) =>
    Effect.flatMap(LessonSectionOperationsService, (svc) =>
      svc.updateLesson(lessonId, { title }, "unchecked")
    ).pipe(Effect.provideService(TargetBranch, TargetBranch.named(branch)));

  it("each edits the same Lesson by Lineage, and each Branch keeps its own value", async () => {
    const seed = await seedWithBranch();
    const other = await createBranch(seed.course.id, "other");
    const otherDraft = await draftOf(other.id);
    const onRework = await lessonIn(seed.reworkDraft, seed.kept.lineageId);
    const onOther = await lessonIn(otherDraft, seed.kept.lineageId);

    await run(renameOn("rework", onRework.id, "welcome on rework"));
    await run(renameOn("other", onOther.id, "welcome on other"));

    expect((await lessonIn(seed.reworkDraft, seed.kept.lineageId)).title).toBe(
      "welcome on rework"
    );
    expect((await lessonIn(otherDraft, seed.kept.lineageId)).title).toBe(
      "welcome on other"
    );
    expect((await lessonIn(seed.draft.id, seed.kept.lineageId)).title).toBe(
      "01.01-welcome"
    );
    expect((await courseBar(seed.course.id, "rework")).uncommittedChanges).toBe(
      1
    );
    expect((await courseBar(seed.course.id, "other")).uncommittedChanges).toBe(
      1
    );
  });

  it("a page on one Branch can't write the other Branch's row", async () => {
    const seed = await seedWithBranch();
    const other = await createBranch(seed.course.id, "other");
    const onOther = await lessonIn(
      await draftOf(other.id),
      seed.kept.lineageId
    );

    const exit = await runExit(renameOn("rework", onOther.id, "crossed"));

    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain(
      "OffTargetBranchError"
    );
  });
});
