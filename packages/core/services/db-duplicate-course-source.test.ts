import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { Effect, Exit, Layer } from "effect";
import { and, eq } from "drizzle-orm";
import { CourseOperationsService } from "./db-course-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import { landOnMain, onFixtureBranch } from "../test-utils/fixture-branch.js";
import * as schema from "../db/schema.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
let testLayer: Layer.Layer<CourseOperationsService>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = CourseOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const runExit = <A, E>(
  eff: Effect.Effect<A, E, CourseOperationsService | ActingUser>
) =>
  Effect.runPromiseExit(
    eff.pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

const run = async <A, E>(
  eff: Effect.Effect<A, E, CourseOperationsService | ActingUser>
) => {
  const exit = await runExit(eff);
  if (Exit.isFailure(exit)) throw new Error(String(exit.cause));
  return exit.value;
};

const duplicate = (sourceCourseId: string, name = "Copy") =>
  Effect.flatMap(CourseOperationsService, (ops) =>
    ops.duplicateCourse({ sourceCourseId, name })
  );

const onlyRow = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row");
  return row;
};

const newCourse = async (name = "Source") => {
  const course = onlyRow(
    await testDb.insert(schema.courses).values({ name }).returning()
  );
  return course.id;
};

const draftHolding = async (courseId: string, sectionTitle: string) => {
  const draft = onlyRow(
    await testDb
      .insert(schema.commits)
      .values({ repoId: courseId, name: "draft" })
      .returning()
  );
  await testDb
    .insert(schema.sections)
    .values({ commitId: draft.id, title: sectionTitle, order: 1 });
  return draft.id;
};

const sectionTitlesOf = async (courseId: string) => {
  const rows = await testDb
    .select({ title: schema.sections.title })
    .from(schema.sections)
    .innerJoin(schema.commits, eq(schema.commits.id, schema.sections.commitId))
    .where(
      and(
        eq(schema.commits.repoId, courseId),
        eq(schema.commits.commitState, "draft")
      )
    );
  return rows.map((r) => r.title).sort();
};

describe("Duplicate Course on a Course with an empty main", () => {
  it("with no Branch named, copies the draft Branch's Draft", async () => {
    const courseId = await newCourse();
    await draftHolding(courseId, "01-from-draft");

    const result = await run(duplicate(courseId));

    expect(await sectionTitlesOf(result.course.id)).toEqual(["01-from-draft"]);
    expect(result.copiedFrom).toEqual({ branch: "draft" });
  });

  it("with nothing on any Branch, makes an empty Course and says so", async () => {
    const courseId = await newCourse();

    const result = await run(duplicate(courseId));

    expect(result.course.name).toBe("Copy");
    expect(await sectionTitlesOf(result.course.id)).toEqual([]);
    expect(result.copiedFrom).toBeNull();
  });

  it("with main named, falls back to the draft Branch too", async () => {
    const courseId = await newCourse();
    await draftHolding(courseId, "01-from-draft");

    const result = await run(onFixtureBranch(duplicate(courseId), "main"));

    expect(await sectionTitlesOf(result.course.id)).toEqual(["01-from-draft"]);
    expect(result.copiedFrom).toEqual({ branch: "draft" });
  });
});

describe("Duplicate Course's source", () => {
  it("with no Branch named, copies main's head when main has one", async () => {
    const courseId = await newCourse();
    const head = onlyRow(
      await testDb
        .insert(schema.commits)
        .values({ repoId: courseId, name: "v1", commitState: "published" })
        .returning()
    );
    await testDb
      .insert(schema.sections)
      .values({ commitId: head.id, title: "01-on-main", order: 1 });
    await landOnMain(testDb, courseId, head.id);
    await draftHolding(courseId, "01-from-draft");

    const result = await run(duplicate(courseId));

    expect(await sectionTitlesOf(result.course.id)).toEqual(["01-on-main"]);
    expect(result.copiedFrom).toEqual({ branch: "main" });
  });

  it("with a Branch named, copies that Branch's Draft", async () => {
    const courseId = await newCourse();
    await draftHolding(courseId, "01-from-draft");

    const result = await run(onFixtureBranch(duplicate(courseId), "draft"));

    expect(await sectionTitlesOf(result.course.id)).toEqual(["01-from-draft"]);
    expect(result.copiedFrom).toEqual({ branch: "draft" });
  });

  it("with an unknown Branch named, is refused and copies nothing", async () => {
    const courseId = await newCourse();
    await draftHolding(courseId, "01-from-draft");

    const exit = await runExit(onFixtureBranch(duplicate(courseId), "nope"));

    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(exit)).toContain("BranchRefusedError");
    expect(await testDb.query.courses.findMany()).toHaveLength(1);
  });
});
