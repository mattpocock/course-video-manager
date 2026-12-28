import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import * as schema from "@/db/schema";
import {
  buildWriteLayer,
  makeRun,
  ndjson,
  seedWrite,
  stderrError,
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let s: WriteSeed;
let laterLessonId: string;
let laterSectionLessonId: string;
let goalOrder = 0;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  run = makeRun(buildWriteLayer(testDb));
});

const inserted = async <T>(rows: Promise<T[]>): Promise<T> => {
  const [row] = await rows;
  if (row === undefined) throw new Error("Nothing was inserted");
  return row;
};

let draftId: string;
let laterSectionId: string;

beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
  const section = await inserted(
    testDb
      .select()
      .from(schema.sections)
      .where(eq(schema.sections.id, s.draftSectionId))
  );
  draftId = section.commitId;
  laterLessonId = (
    await inserted(
      testDb
        .insert(schema.lessons)
        .values({ sectionId: s.draftSectionId, title: "Later", order: 2 })
        .returning()
    )
  ).id;
  laterSectionId = (
    await inserted(
      testDb
        .insert(schema.sections)
        .values({ commitId: draftId, title: "02-next", order: 2 })
        .returning()
    )
  ).id;
  laterSectionLessonId = (
    await inserted(
      testDb
        .insert(schema.lessons)
        .values({ sectionId: laterSectionId, title: "Next", order: 1 })
        .returning()
    )
  ).id;
});

const goal = async (title: string, lessonId: string | null) =>
  (
    await inserted(
      testDb
        .insert(schema.learningGoals)
        .values({ commitId: draftId, lessonId, title, order: ++goalOrder })
        .returning()
    )
  ).id;

const depend = (dependentId: string, prerequisiteId: string) =>
  testDb
    .insert(schema.learningGoalDependencies)
    .values({ dependentId, prerequisiteId });

const setLessonDependencies = (lessonId: string, dependencies: string[]) =>
  testDb
    .update(schema.lessons)
    .set({ dependencies })
    .where(eq(schema.lessons.id, lessonId));

const validate = () => run(["course", "validate", s.courseId]);

describe("course validate", () => {
  it("prints nothing and exits 0 for a clean Course", async () => {
    const a = await goal("A", s.lessonId);
    const b = await goal("B", laterLessonId);
    const free = await goal("Free", null);
    await depend(b, a);
    await depend(a, free);
    await setLessonDependencies(laterLessonId, [s.lessonId]);

    const result = await validate();

    expect(result).toEqual({ stdout: "", stderr: "", exitCode: 0 });
  });

  it("prints each data flag as one NDJSON line and still exits 0, and none for stored Lesson dependencies that disagree with the goals", async () => {
    const a = await goal("A", s.lessonId);
    const b = await goal("B", laterLessonId);
    const c = await goal("C", laterSectionLessonId);
    await depend(a, b);
    await depend(b, c);
    await setLessonDependencies(s.lessonId, [laterLessonId]);
    await setLessonDependencies(laterSectionLessonId, [s.lessonId]);

    const { stdout, stderr, exitCode } = await validate();

    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(stdout.endsWith("\n")).toBe(true);
    expect(ndjson(stdout)).toEqual([
      {
        kind: "order-violation",
        goalId: a,
        lessonId: s.lessonId,
        sectionId: s.draftSectionId,
        prerequisiteId: b,
        prerequisiteLessonId: laterLessonId,
        prerequisiteSectionId: s.draftSectionId,
      },
      {
        kind: "order-violation",
        goalId: b,
        lessonId: laterLessonId,
        sectionId: s.draftSectionId,
        prerequisiteId: c,
        prerequisiteLessonId: laterSectionLessonId,
        prerequisiteSectionId: laterSectionId,
      },
    ]);
  });

  it("prints the Ambiguity Flags from the Diagram Layout beside the data flags; a goal box over another Lesson's box, or outside its own, raises none", async () => {
    const inBoth = await goal("In both", s.lessonId);
    const covered = await goal("Covered", null);
    const strayed = await goal("Strayed", laterSectionLessonId);
    await setLessonDependencies(laterSectionLessonId, []);
    const lineageOfLesson = async (id: string) => {
      const [row] = await testDb
        .select({ lineageId: schema.lessons.lineageId })
        .from(schema.lessons)
        .where(eq(schema.lessons.id, id));
      if (!row) throw new Error(`no Lesson ${id}`);
      return row.lineageId;
    };
    const lineageOfGoal = async (id: string) => {
      const [row] = await testDb
        .select({ lineageId: schema.learningGoals.lineageId })
        .from(schema.learningGoals)
        .where(eq(schema.learningGoals.id, id));
      if (!row) throw new Error(`no goal ${id}`);
      return row.lineageId;
    };
    const box = async (
      kind: "goal" | "lesson",
      id: string,
      x: number,
      y: number,
      w: number,
      h: number
    ) => ({
      courseId: s.courseId,
      kind,
      lineageId:
        kind === "goal" ? await lineageOfGoal(id) : await lineageOfLesson(id),
      x,
      y,
      w,
      h,
    });
    await testDb
      .insert(schema.diagramLayoutRows)
      .values([
        await box("lesson", s.lessonId, 0, 0, 500, 300),
        await box("lesson", laterLessonId, 400, 0, 500, 300),
        await box("lesson", laterSectionLessonId, 0, 1000, 500, 300),
        await box("goal", inBoth, 320, 100, 160, 100),
        await box("goal", covered, 700, 100, 100, 100),
        await box("goal", strayed, 2000, 1000, 100, 100),
      ]);

    const { stdout, exitCode } = await validate();

    expect(exitCode).toBe(0);
    expect(ndjson(stdout)).toEqual([
      {
        kind: "goal-in-two-lessons",
        goalId: inBoth,
        lessonIds: [s.lessonId, laterLessonId],
      },
      { kind: "overlapping-lessons", lessonIds: [s.lessonId, laterLessonId] },
    ]);
  });

  it("exits 2 for an unknown Course", async () => {
    const result = await run(["course", "validate", crypto.randomUUID()]);

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(stderrError<{ _tag: string }>(result.stderr)._tag).toBe(
      "NotFoundError"
    );
  });
});

describe("course validate help", () => {
  it("no longer describes a Lesson Dependency mismatch, here or at the top level", async () => {
    const validateHelp = await run(["course", "validate", "--help"]);
    const courseHelp = await run(["course", "--help"]);
    const rootHelp = await run(["--help"]);

    expect(validateHelp.stdout).toContain("order-violation");
    expect(validateHelp.stdout).not.toMatch(/lesson-order|section-order/);
    for (const help of [validateHelp, courseHelp, rootHelp]) {
      expect(help.exitCode).toBe(0);
      expect(help.stdout).not.toMatch(
        /lesson-dependency-mismatch|Lesson Dependencies differ/i
      );
    }
  });
});
