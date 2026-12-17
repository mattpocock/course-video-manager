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
  expect(all[0]).toMatch(
    /^warning: Pitches are deprecated \(ADR 0064, mattpocock\/personal-wiki#1045\)/
  );
  expect(all[0]).toContain("Planning Diagram");
  expect(all[0]).toContain("Animatic");
};

interface PitchRow {
  readonly id: string;
  readonly title: string;
  readonly priority: number;
  readonly archived: boolean;
}
const pitchOf = (stdout: string) => one<PitchRow>(stdout);

const createPitch = async (title: string): Promise<PitchRow> =>
  pitchOf((await run(["pitch", "create", "--title", title])).stdout);

describe("cvm pitch writes warn that Pitches are deprecated", () => {
  it("create warns on stderr and still prints the created Pitch", async () => {
    const { stdout, stderr, exitCode } = await run([
      "pitch",
      "create",
      "--title",
      "An idea",
    ]);
    expect(exitCode).toBe(0);
    expectOnlyTheWarning(stderr);
    expect(pitchOf(stdout)).toMatchObject({
      title: "An idea",
      archived: false,
    });
  });

  it("update warns on stderr and still prints the patched Pitch", async () => {
    const pitch = await createPitch("Old");
    const { stdout, stderr, exitCode } = await run([
      "pitch",
      "update",
      "--title",
      "New",
      "--priority",
      "1",
      pitch.id,
    ]);
    expect(exitCode).toBe(0);
    expectOnlyTheWarning(stderr);
    expect(pitchOf(stdout)).toMatchObject({
      id: pitch.id,
      title: "New",
      priority: 1,
    });
  });

  it("a failing write keeps its exit code, with its error after the warning", async () => {
    const { stdout, stderr, exitCode } = await run([
      "pitch",
      "update",
      "--title",
      "New",
      "pit_missing",
    ]);
    expect(exitCode).toBe(2);
    expect(stdout).toBe("");
    const [warning, ...rest] = lines(stderr);
    expect(warning).toMatch(/^warning: Pitches are deprecated/);
    expect(rest).toHaveLength(1);
    expect(stderrError<{ _tag: string }>(stderr)._tag).toBe("NotFoundError");
  });
});

describe("Pitch reads stay silent", () => {
  it("pitch list prints no warning", async () => {
    const { stdout, stderr, exitCode } = await run(["pitch", "list"]);
    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(ndjson(stdout)).toMatchObject([{ id: s.pitchActiveId }]);
  });

  it("pitch get and pitch tree print no warning", async () => {
    const get = await run(["pitch", "get", s.pitchActiveId]);
    expect(get.exitCode).toBe(0);
    expect(get.stderr).toBe("");
    const tree = await run(["pitch", "tree", s.pitchActiveId]);
    expect(tree.exitCode).toBe(0);
    expect(tree.stderr).toBe("");
  });
});

describe("cvm pitch --help", () => {
  it("says Pitches are deprecated and names what replaces them", async () => {
    const { stdout, exitCode } = await run(["pitch", "--help"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain(
      "DEPRECATED (ADR 0064, mattpocock/personal-wiki#1045)"
    );
    expect(stdout).toContain("Planning Diagram");
    expect(stdout).toContain("Animatic");
  });
});
