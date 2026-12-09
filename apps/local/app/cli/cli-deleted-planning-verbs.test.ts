import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import {
  buildWriteLayer,
  makeRun,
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

const oldScriptOf = async (videoId: string) => {
  const [row] = await testDb
    .select({ script: schema.videos.script })
    .from(schema.videos)
    .where(eq(schema.videos.id, videoId));
  return row?.script;
};

describe("the deleted planning nouns", () => {
  it.each([
    [["beat", "list", "--video", "v"]],
    [["clip-mockup-chapter", "list", "--video", "v"]],
  ])("%j is an unknown command (exit 3)", async (argv) => {
    const r = await run(argv);

    expect(r.exitCode).toBe(3);
    expect(r.stdout).toBe("");
  });
});

describe("the deleted Script verb and flags", () => {
  it("video script is an unknown command (exit 3)", async () => {
    const r = await run(["video", "script", s.lessonVideoId]);

    expect(r.exitCode).toBe(3);
    expect(r.stdout).toBe("");
  });

  it.each([
    [["--script", "new text"]],
    [["--script-file", "/tmp/does-not-matter.md"]],
  ])(
    "video update %j is an unknown argument, and the Old Script is untouched",
    async (flag) => {
      await testDb
        .update(schema.videos)
        .set({ script: "INT. DESK - DAY" })
        .where(eq(schema.videos.id, s.lessonVideoId));

      const r = await run(["video", "update", ...flag, s.lessonVideoId]);

      expect(r.exitCode).toBe(3);
      expect(r.stdout).toBe("");
      expect(r.stderr).toContain(`unknown argument: '${flag[0]}'`);
      expect(await oldScriptOf(s.lessonVideoId)).toBe("INT. DESK - DAY");
    }
  );
});

describe("learning-goal update", () => {
  it("--unlink-beat is an unknown argument (exit 3)", async () => {
    const r = await run([
      "learning-goal",
      "update",
      "--unlink-beat",
      "b",
      "--title",
      "T",
      "g",
    ]);

    expect(r.exitCode).toBe(3);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("unknown argument: '--unlink-beat'");
  });
});
