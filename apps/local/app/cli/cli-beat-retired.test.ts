import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import {
  buildWriteLayer,
  makeRun,
  one,
  seedWrite,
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

describe("the retired beat noun", () => {
  it.each([
    ["list", ["beat", "list", "--video", "v"]],
    ["add", ["beat", "add", "--video", "v", "--title", "T"]],
    ["help", ["beat", "--help"]],
  ])("refuses %s with exit 3, pointing at cvm chapter", async (_, argv) => {
    const r = await run(argv);

    expect(r.exitCode).toBe(3);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("cvm chapter");
    expect(r.stderr).toContain("link-goal");
  });
});

describe("cvm learning-goal update --unlink-beat", () => {
  it("is refused with exit 3, pointing at cvm chapter unlink-goal", async () => {
    const goal = one<{ id: string }>(
      (
        await run([
          "learning-goal",
          "create",
          "--course",
          s.courseId,
          "--title",
          "Goal",
        ])
      ).stdout
    );

    const r = await run([
      "learning-goal",
      "update",
      "--unlink-beat",
      "b",
      goal.id,
    ]);

    expect(r.exitCode).toBe(3);
    expect(r.stderr).toContain("unlink-goal");
  });
});
