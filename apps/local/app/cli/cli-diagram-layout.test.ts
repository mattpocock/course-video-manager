import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import * as schema from "@/db/schema";
import {
  buildWriteLayer,
  failureOf,
  makeRun,
  ndjson,
  one,
  type RunResult,
} from "./cli-write-test-harness";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
  run = makeRun(buildWriteLayer(testDb));
});

const first = <T>(rows: T[]): T => {
  const [row] = rows;
  if (!row) throw new Error("nothing inserted");
  return row;
};

const seed = async () => {
  const course = first(
    await testDb
      .insert(schema.courses)
      .values({ name: "Synthetic", slug: "synthetic" })
      .returning()
  );
  const draft = first(
    await testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: "" })
      .returning()
  );
  const section = first(
    await testDb
      .insert(schema.sections)
      .values({
        commitId: draft.id,
        title: "01-synthetic",
        order: 1,
        lineageId: "section-lineage",
      })
      .returning()
  );
  const lesson = first(
    await testDb
      .insert(schema.lessons)
      .values({
        sectionId: section.id,
        title: "Synthetic Lesson",
        order: 1,
        lineageId: "lesson-lineage",
      })
      .returning()
  );
  const goal = first(
    await testDb
      .insert(schema.learningGoals)
      .values({
        commitId: draft.id,
        lessonId: lesson.id,
        sectionId: section.id,
        title: "Read a synthetic annotation",
        lineageId: "goal-lineage",
        order: 1,
      })
      .returning()
  );
  return { courseId: course.id, goalId: goal.id, lessonId: lesson.id };
};

let s: Awaited<ReturnType<typeof seed>>;
beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seed();
});

describe("cvm diagram-layout", () => {
  it("sets a goal's position by its Lineage and reads it back by its id", async () => {
    const set = await run([
      "diagram-layout",
      "set",
      "--course",
      s.courseId,
      "--kind",
      "goal",
      "--left",
      "120",
      "--top=-40",
      "goal-lineage",
    ]);
    expect(set.stderr).toBe("");
    expect(set.exitCode).toBe(0);
    expect(one(set.stdout)).toMatchObject({
      kind: "goal",
      lineageId: "goal-lineage",
      x: 120,
      y: -40,
      w: 260,
      h: 112,
    });

    const get = await run([
      "diagram-layout",
      "get",
      "--course",
      s.courseId,
      "--kind",
      "goal",
      s.goalId,
    ]);
    expect(get.exitCode).toBe(0);
    expect(one(get.stdout)).toMatchObject({
      lineageId: "goal-lineage",
      x: 120,
      y: -40,
    });
  });

  it("resizes a Lesson's box, keeps its size when only moved, and lists the whole Diagram Layout", async () => {
    const at = (...flags: string[]) =>
      run([
        "diagram-layout",
        "set",
        "--course",
        s.courseId,
        "--kind",
        "lesson",
        ...flags,
        s.lessonId,
      ]);
    await at("--left", "0", "--top", "0", "--width", "600", "--height", "400");
    await at("--left", "50", "--top", "60");
    await run([
      "diagram-layout",
      "colour",
      "--course",
      s.courseId,
      "--colour",
      "teal",
      "section-lineage",
    ]);

    const listed = ndjson(
      (await run(["diagram-layout", "list", s.courseId])).stdout
    );
    expect(listed).toEqual([
      expect.objectContaining({
        kind: "lesson",
        lineageId: "lesson-lineage",
        x: 50,
        y: 60,
        w: 600,
        h: 400,
      }),
      expect.objectContaining({
        kind: "section",
        lineageId: "section-lineage",
        colour: "teal",
      }),
    ]);
  });

  it("exits 2 for a box with no position, and for a Lineage the Course doesn't have", async () => {
    const unplaced = await run([
      "diagram-layout",
      "get",
      "--course",
      s.courseId,
      "--kind",
      "goal",
      "goal-lineage",
    ]);
    expect(unplaced.exitCode).toBe(2);
    expect(failureOf(unplaced).message).toContain(
      "has no box on the Planning Diagram"
    );

    const unknown = await run([
      "diagram-layout",
      "set",
      "--course",
      s.courseId,
      "--kind",
      "goal",
      "--left",
      "0",
      "--top",
      "0",
      "no-such-lineage",
    ]);
    expect(unknown.exitCode).toBe(2);
  });
});
