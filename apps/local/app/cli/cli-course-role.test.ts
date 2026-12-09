import { describe, it, expect, beforeAll, beforeEach } from "vitest";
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
  stderrError,
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";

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

interface CourseRow {
  id: string;
  role: string | null;
}

const rows = <T>(stdout: string): T[] => ndjson(stdout) as T[];

const roleInList = async (courseId: string) =>
  rows<CourseRow>((await run(["course", "list"])).stdout).find(
    (c) => c.id === courseId
  )?.role;

const roleInGet = async (courseId: string) =>
  one<CourseRow>((await run(["course", "get", courseId])).stdout).role;

describe("cvm course update --role (the Course Role)", () => {
  it("a new Course is unclassified: role null in list and get", async () => {
    expect(await roleInList(s.courseId)).toBeNull();
    expect(await roleInGet(s.courseId)).toBeNull();
  });

  it("sets each role, echoes the Course, and list and get show it", async () => {
    for (const role of ["revenue", "audience", "internal"]) {
      const result = await run([
        "course",
        "update",
        "--role",
        role,
        s.courseId,
      ]);
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe("");
      expect(one<CourseRow>(result.stdout)).toMatchObject({
        id: s.courseId,
        role,
      });
      expect(await roleInList(s.courseId)).toBe(role);
      expect(await roleInGet(s.courseId)).toBe(role);
    }
  });

  it("--role unclassified clears it back to null", async () => {
    await run(["course", "update", "--role", "revenue", s.courseId]);
    const result = await run([
      "course",
      "update",
      "--role",
      "unclassified",
      s.courseId,
    ]);
    expect(result.exitCode).toBe(0);
    expect(one<CourseRow>(result.stdout).role).toBeNull();
    expect(await roleInGet(s.courseId)).toBeNull();
  });

  it("refuses an unknown role (exit 3) and leaves the Course alone", async () => {
    const result = await run([
      "course",
      "update",
      "--role",
      "paid",
      s.courseId,
    ]);
    expect(result.exitCode).toBe(3);
    expect(result.stdout).toBe("");
    expect(await roleInGet(s.courseId)).toBeNull();
  });

  it("refuses a missing --role (exit 3)", async () => {
    const result = await run(["course", "update", s.courseId]);
    expect(result.exitCode).toBe(3);
    expect(result.stdout).toBe("");
  });

  it("an unknown Course id is a not-found (exit 2)", async () => {
    const result = await run([
      "course",
      "update",
      "--role",
      "revenue",
      "00000000-0000-0000-0000-000000000000",
    ]);
    expect(result.exitCode).toBe(2);
    expect(stderrError<{ _tag: string }>(result.stderr)._tag).toBe(
      "NotFoundError"
    );
  });
});
