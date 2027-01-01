import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import {
  buildWriteLayer,
  makeRun,
  ndjson,
  one,
  seedWrite,
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";
import * as schema from "@/db/schema";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
  run = makeRun(buildWriteLayer(testDb));
});

let s: WriteSeed;
beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
});

interface Lesson {
  id: string;
  priority: number;
  priorityFromGoals: boolean;
}

const first = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row");
  return row;
};

const addGoal = async (priority: number) => {
  const section = first(
    await testDb
      .select({ commitId: schema.sections.commitId })
      .from(schema.sections)
      .where(eq(schema.sections.id, s.draftSectionId))
  );
  await testDb.insert(schema.learningGoals).values({
    commitId: section.commitId,
    lessonId: s.lessonId,
    order: priority,
    priority,
  });
};

describe("a Lesson's derived priority in the cvm CLI", () => {
  it("lesson get and lesson list print its most important goal's priority", async () => {
    await addGoal(3);
    await addGoal(1);
    const got = one<Lesson>((await run(["lesson", "get", s.lessonId])).stdout);
    expect(got).toMatchObject({ priority: 1, priorityFromGoals: true });
    const listed = ndjson(
      (await run(["lesson", "list", "--section", s.draftSectionId])).stdout
    );
    expect(listed).toContainEqual(
      expect.objectContaining({
        id: s.lessonId,
        priority: 1,
        priorityFromGoals: true,
      })
    );
  });

  it("lesson update --priority on a Lesson with goals => invalid input, exit 3, nothing written", async () => {
    await addGoal(2);
    const { exitCode, stdout, stderr } = await run([
      "lesson",
      "update",
      "--priority",
      "1",
      s.lessonId,
    ]);
    expect(exitCode).toBe(3);
    expect(stdout).toBe("");
    expect(stderr).toMatch(/Learning Goal/);
    const row = first(
      await testDb
        .select({ priority: schema.lessons.priority })
        .from(schema.lessons)
        .where(eq(schema.lessons.id, s.lessonId))
    );
    expect(row.priority).toBe(2);
  });

  it("lesson update --priority on a goal-less Lesson still sets it by hand", async () => {
    const updated = one<Lesson>(
      (await run(["lesson", "update", "--priority", "3", s.lessonId])).stdout
    );
    expect(updated).toMatchObject({ priority: 3, priorityFromGoals: false });
  });
});
