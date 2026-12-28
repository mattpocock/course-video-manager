import { onFixtureBranch } from "../test-utils/fixture-branch.js";
import { describe, it, expect } from "vitest";
import { Effect, Layer } from "effect";
import { and, eq, inArray } from "drizzle-orm";
import * as schema from "../db/schema.js";
import { CourseOperationsService } from "./db-course-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { createBranchOperations } from "./db-branch-operations.server.js";
import {
  run,
  only,
  commit,
  revertedDraft,
  seedCourse,
  testDb,
  useRevertTestDb,
  type Seed,
} from "./commit-revert-test-harness.js";
import { ActingUser } from "./acting-user.js";

useRevertTestDb();

const duplicate = (sourceCourseId: string, name: string) =>
  Effect.runPromise(
    onFixtureBranch(
      Effect.flatMap(CourseOperationsService, (svc) =>
        svc.duplicateCourse({ sourceCourseId, name })
      )
    ).pipe(
      Effect.provide(
        CourseOperationsService.Default.pipe(
          Layer.provide(
            Layer.succeed(DrizzleService, DrizzleService.make(testDb))
          ),
          Layer.merge(ActingUser.test)
        )
      )
    )
  );

const seedWhereSetupDependsOnWelcome = async () => {
  const seed = await seedCourse();
  await testDb
    .update(schema.lessons)
    .set({ dependencies: [seed.kept.id] })
    .where(eq(schema.lessons.id, seed.doomed.id));
  return seed;
};

const lessonsIn = async (commitId: string) => {
  const sectionIds = (
    await testDb
      .select({ id: schema.sections.id })
      .from(schema.sections)
      .where(eq(schema.sections.commitId, commitId))
  ).map((s) => s.id);
  return testDb
    .select()
    .from(schema.lessons)
    .where(
      and(
        inArray(schema.lessons.sectionId, sectionIds),
        eq(schema.lessons.archived, false)
      )
    );
};

const dependencyTitlesByLessonTitle = async (commitId: string) => {
  const rows = await lessonsIn(commitId);
  const titleOf = new Map(rows.map((l) => [l.id, l.title]));
  return Object.fromEntries(
    rows.map((l) => [
      l.title,
      (l.dependencies ?? []).map((id) => titleOf.get(id) ?? `foreign:${id}`),
    ])
  );
};

describe("Lesson Dependencies across copies", () => {
  it("Duplicate Course points each dependency at the copied Lesson", async () => {
    const seed = await seedWhereSetupDependsOnWelcome();

    const { version } = await duplicate(seed.course.id, "Copy");

    expect(await dependencyTitlesByLessonTitle(version.id)).toEqual({
      "01.01-welcome": [],
      "01.02-setup": ["01.01-welcome"],
    });
  });

  it("Duplicate Course drops a dependency on a Lesson it does not copy", async () => {
    const seed = await seedWhereSetupDependsOnWelcome();
    await testDb
      .update(schema.lessons)
      .set({ archived: true })
      .where(eq(schema.lessons.id, seed.kept.id));

    const { version } = await duplicate(seed.course.id, "Copy");

    expect(await dependencyTitlesByLessonTitle(version.id)).toEqual({
      "01.02-setup": [],
    });
  });

  it("a Commit points each dependency at its own copy of the Lesson", async () => {
    const seed = await seedWhereSetupDependsOnWelcome();

    const v1 = await commit(seed.course.id, "v1");

    expect(await dependencyTitlesByLessonTitle(v1.id)).toEqual({
      "01.01-welcome": [],
      "01.02-setup": ["01.01-welcome"],
    });
  });

  it("a Commit re-points a dependency left naming another version's row, by Lineage", async () => {
    const seed = await seedWhereSetupDependsOnWelcome();
    const v1 = await commit(seed.course.id, "v1");
    const v1Welcome = only(
      (await lessonsIn(v1.id)).filter((l) => l.title === "01.01-welcome")
    );
    await testDb
      .update(schema.lessons)
      .set({ dependencies: [v1Welcome.id] })
      .where(eq(schema.lessons.id, seed.doomed.id));

    const v2 = await commit(seed.course.id, "v2");

    expect(await dependencyTitlesByLessonTitle(v2.id)).toEqual({
      "01.01-welcome": [],
      "01.02-setup": ["01.01-welcome"],
    });
  });

  it("a Branch points each dependency at the Branch's own copy of the Lesson", async () => {
    const seed = await seedWhereSetupDependsOnWelcome();
    const v1 = await commit(seed.course.id, "v1");

    const branch = await run(
      createBranchOperations(testDb).createBranch(seed.course.id, "work")
    );
    const draft = only(
      await testDb
        .select({ id: schema.commits.id })
        .from(schema.commits)
        .where(eq(schema.commits.branchId, branch.id))
    );

    expect(draft.id).not.toBe(v1.id);
    expect(await dependencyTitlesByLessonTitle(draft.id)).toEqual({
      "01.01-welcome": [],
      "01.02-setup": ["01.01-welcome"],
    });
  });

  const reviseAndRevert = async (seed: Seed) => {
    await commit(seed.course.id, "v1");
    await testDb
      .update(schema.lessons)
      .set({ dependencies: [] })
      .where(eq(schema.lessons.id, seed.doomed.id));
    const v2 = await commit(seed.course.id, "v2");
    return revertedDraft(v2.id);
  };

  it("a Revert restores the dependencies onto the revert Branch's own Lessons", async () => {
    const seed = await seedWhereSetupDependsOnWelcome();

    const { commit: reverted, draftId } = await reviseAndRevert(seed);

    expect(await dependencyTitlesByLessonTitle(draftId)).toEqual({
      "01.01-welcome": [],
      "01.02-setup": ["01.01-welcome"],
    });
    const lessons = await lessonsIn(draftId);
    const welcome = only(lessons.filter((l) => l.title === "01.01-welcome"));
    expect(
      only(lessons.filter((l) => l.title === "01.02-setup")).dependencies
    ).toEqual([welcome.id]);
    expect(await dependencyTitlesByLessonTitle(reverted?.id ?? "")).toEqual({
      "01.01-welcome": [],
      "01.02-setup": ["01.01-welcome"],
    });
  });

  it("a Revert that brings back a removed Lesson points dependencies at its new Branch row", async () => {
    const seed = await seedWhereSetupDependsOnWelcome();
    await commit(seed.course.id, "v1");
    await testDb
      .delete(schema.lessons)
      .where(eq(schema.lessons.id, seed.kept.id));
    const v2 = await commit(seed.course.id, "v2");

    const { draftId } = await revertedDraft(v2.id);

    expect(await dependencyTitlesByLessonTitle(draftId)).toEqual({
      "01.01-welcome": [],
      "01.02-setup": ["01.01-welcome"],
    });
  });
});
