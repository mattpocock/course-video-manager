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
  stderrError,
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

const lines = (text: string) => text.split("\n").filter((l) => l.length > 0);

const expectOnlyTheWarning = (stderr: string) => {
  const all = lines(stderr);
  expect(all).toHaveLength(1);
  expect(all[0]).toMatch(/^warning: Beats are deprecated/);
  expect(all[0]).toContain("Planning Diagram");
  expect(all[0]).toContain("Animatic");
};

interface BeatRow {
  readonly id: string;
  readonly title: string;
  readonly order: string;
  readonly archived: boolean;
  readonly learningGoalIds: string[];
}
const beatOf = (stdout: string) => one<BeatRow>(stdout);
const rowsOf = <T extends object>(stdout: string): T[] => ndjson(stdout) as T[];

const createGoal = async (): Promise<string> =>
  one<{ id: string }>(
    (
      await run([
        "learning-goal",
        "create",
        "--section",
        s.draftSectionId,
        "--title",
        "Goal",
      ])
    ).stdout
  ).id;

const addBeat = async (title: string): Promise<BeatRow> =>
  beatOf(
    (await run(["beat", "add", "--video", s.lessonVideoId, "--title", title]))
      .stdout
  );

describe("cvm beat writes warn that Beats are deprecated", () => {
  it("add warns on stderr and still prints the created Beat", async () => {
    const { stdout, stderr, exitCode } = await run([
      "beat",
      "add",
      "--video",
      s.lessonVideoId,
      "--title",
      "Intro",
    ]);
    expect(exitCode).toBe(0);
    expectOnlyTheWarning(stderr);
    expect(beatOf(stdout)).toMatchObject({ title: "Intro", archived: false });
  });

  it("update warns on stderr and still prints the patched Beat", async () => {
    const beat = await addBeat("Old");
    const { stdout, stderr, exitCode } = await run([
      "beat",
      "update",
      "--title",
      "New",
      beat.id,
    ]);
    expect(exitCode).toBe(0);
    expectOnlyTheWarning(stderr);
    expect(beatOf(stdout)).toMatchObject({ id: beat.id, title: "New" });
  });

  it("move warns on stderr and still moves the Beat", async () => {
    const first = await addBeat("First");
    const second = await addBeat("Second");
    const { stdout, stderr, exitCode } = await run([
      "beat",
      "move",
      "--video",
      s.lessonVideoId,
      "--before",
      first.id,
      second.id,
    ]);
    expect(exitCode).toBe(0);
    expectOnlyTheWarning(stderr);
    expect(beatOf(stdout).id).toBe(second.id);
    const listed = rowsOf<BeatRow>(
      (await run(["beat", "list", "--video", s.lessonVideoId])).stdout
    );
    expect(listed.map((b) => b.id)).toEqual([second.id, first.id]);
  });

  it("delete warns on stderr and still deletes the Beat", async () => {
    const beat = await addBeat("Doomed");
    const { stdout, stderr, exitCode } = await run(["beat", "delete", beat.id]);
    expect(exitCode).toBe(0);
    expectOnlyTheWarning(stderr);
    expect(beatOf(stdout)).toMatchObject({ id: beat.id, archived: true });
  });

  it("a failing write keeps its exit code, with its error after the warning", async () => {
    const { stdout, stderr, exitCode } = await run([
      "beat",
      "delete",
      "beat_missing",
    ]);
    expect(exitCode).toBe(2);
    expect(stdout).toBe("");
    const [warning, ...rest] = lines(stderr);
    expect(warning).toMatch(/^warning: Beats are deprecated/);
    expect(rest).toHaveLength(1);
    expect(stderrError<{ _tag: string }>(stderr)._tag).toBe("NotFoundError");
  });

  it("learning-goal update --unlink-beat warns and still unlinks", async () => {
    const goalId = await createGoal();
    const beat = await addBeat("Linked");
    await run(["beat", "update", "--learning-goal", goalId, beat.id]);

    const { stdout, stderr, exitCode } = await run([
      "learning-goal",
      "update",
      "--unlink-beat",
      beat.id,
      goalId,
    ]);
    expect(exitCode).toBe(0);
    expectOnlyTheWarning(stderr);
    expect(one<{ beatIds: string[] }>(stdout).beatIds).toEqual([]);
  });

  it("learning-goal update without --unlink-beat prints no warning", async () => {
    const goalId = await createGoal();
    const { stderr, exitCode } = await run([
      "learning-goal",
      "update",
      "--title",
      "Renamed",
      goalId,
    ]);
    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
  });
});

describe("Beat reads stay silent", () => {
  it("beat list prints no warning", async () => {
    await addBeat("Existing");
    const { stdout, stderr, exitCode } = await run([
      "beat",
      "list",
      "--video",
      s.lessonVideoId,
    ]);
    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(ndjson(stdout)).toHaveLength(1);
  });

  it("a goal's beatIds read prints no warning", async () => {
    const goalId = await createGoal();
    const { stderr, exitCode } = await run(["learning-goal", "get", goalId]);
    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
  });
});

describe("cvm beat --help", () => {
  it("says Beats are deprecated and names what replaces them", async () => {
    const { stdout, exitCode } = await run(["beat", "--help"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("DEPRECATED (ADR 0062)");
    expect(stdout).toContain("Planning Diagram");
    expect(stdout).toContain("Animatic");
  });
});
