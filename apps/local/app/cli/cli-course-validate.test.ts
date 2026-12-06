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
  draftId = section.repoVersionId;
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
        .values({ repoVersionId: draftId, title: "02-next", order: 2 })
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
        .values({ repoVersionId: draftId, lessonId, title, order: ++goalOrder })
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

  it("prints each data flag as one NDJSON line and still exits 0", async () => {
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
        kind: "lesson-order",
        goalId: a,
        lessonId: s.lessonId,
        prerequisiteId: b,
        prerequisiteLessonId: laterLessonId,
      },
      {
        kind: "section-order",
        goalId: b,
        lessonId: laterLessonId,
        sectionId: s.draftSectionId,
        prerequisiteId: c,
        prerequisiteLessonId: laterSectionLessonId,
        prerequisiteSectionId: laterSectionId,
      },
      {
        kind: "lesson-dependency-mismatch",
        lessonId: laterLessonId,
        missing: [laterSectionLessonId],
        extra: [],
      },
      {
        kind: "lesson-dependency-mismatch",
        lessonId: laterSectionLessonId,
        missing: [],
        extra: [s.lessonId],
      },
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
