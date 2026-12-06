import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterAll,
  vi,
} from "vitest";
import nodeFs from "node:fs";
import os from "node:os";
import nodePath from "node:path";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { LOCAL_MACHINE_ENV_KEY } from "./env";
import {
  failureOf,
  makeTempClipMockupDir,
  ndjson,
  one,
  seedWrite,
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";
import {
  addArgv,
  fakeSpeech,
  makeClipMockupRun,
} from "./cli-clip-mockup-test-harness";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let s: WriteSeed;
let frames: ReturnType<typeof makeTempClipMockupDir>;
let sourceDir: string;
const speech = fakeSpeech();

interface Row {
  type: "chapter" | "clipMockup";
  id: string;
  line?: string;
  name?: string;
  chapterId?: string | null;
  position: number | null;
}

const rowsOf = <T>(stdout: string): T[] => ndjson(stdout) as T[];

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  run = makeClipMockupRun(testDb, speech);
  frames = makeTempClipMockupDir();
  sourceDir = nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), "cvm-cmch-src-"));
});

afterAll(() => {
  frames.cleanup();
  nodeFs.rmSync(sourceDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
  nodeFs.rmSync(frames.dir, { recursive: true, force: true });
  nodeFs.mkdirSync(frames.dir, { recursive: true });
  speech.spoken.length = 0;
  vi.stubEnv(LOCAL_MACHINE_ENV_KEY, "true");
});

const moment = (line: string) => {
  const image = nodePath.join(sourceDir, `${line}.png`);
  nodeFs.writeFileSync(image, "PNG-BYTES");
  return { say: line, image };
};

const addChapter = async (videoId: string, title: string) =>
  one<{ id: string }>(
    (await run(["chapter", "add", "--video", videoId, "--title", title])).stdout
  ).id;

const add = async (
  videoId: string,
  entries: ReadonlyArray<unknown>,
  chapterId?: string
) => {
  const r = await run([
    ...addArgv(videoId, entries),
    ...(chapterId === undefined ? [] : ["--chapter", chapterId]),
  ]);
  return { ...r, rows: r.exitCode === 0 ? rowsOf<Row>(r.stdout) : [] };
};

const listWithChapters = async (videoId: string) =>
  rowsOf<Row>(
    (await run(["clip-mockup", "list", "--video", videoId, "--with-chapters"]))
      .stdout
  );

const animatic = async (videoId: string) =>
  (await listWithChapters(videoId)).map((row) =>
    row.type === "chapter" ? `# ${row.name}` : row.line
  );

const idOf = (rows: readonly Row[], line: string) =>
  rows.find((row) => row.line === line)?.id ?? "";

describe("clip-mockup add", () => {
  it("--chapter adds the run at the end of that Chapter", async () => {
    const setup = await addChapter(s.lessonVideoId, "Setup");
    const fix = await addChapter(s.lessonVideoId, "Fix");
    await add(s.lessonVideoId, [moment("One")], setup);
    await add(s.lessonVideoId, [moment("Three")], fix);

    const r = await add(s.lessonVideoId, [moment("Two")], setup);

    expect(r.exitCode).toBe(0);
    expect(r.rows[0]?.chapterId).toBe(setup);
    expect(await animatic(s.lessonVideoId)).toEqual([
      "# Setup",
      "One",
      "Two",
      "# Fix",
      "Three",
    ]);
  });

  it("a batch's chapter entry opens a real Chapter, and the entries after it land in it", async () => {
    const setup = await addChapter(s.lessonVideoId, "Setup");

    const r = await add(
      s.lessonVideoId,
      [moment("One"), { chapter: "Payoff" }, moment("Two"), moment("Three")],
      setup
    );

    expect(r.exitCode).toBe(0);
    expect(r.rows.map((row) => row.type)).toEqual([
      "clipMockup",
      "chapter",
      "clipMockup",
      "clipMockup",
    ]);
    const chapters = rowsOf<{ name: string }>(
      (await run(["chapter", "list", "--video", s.lessonVideoId])).stdout
    );
    expect(chapters.map((c) => c.name)).toEqual(["Setup", "Payoff"]);
    expect(await animatic(s.lessonVideoId)).toEqual([
      "# Setup",
      "One",
      "# Payoff",
      "Two",
      "Three",
    ]);
  });

  it("refuses a Chapter of another Video", async () => {
    const elsewhere = await addChapter(s.standaloneActiveId, "Elsewhere");

    const r = await add(s.lessonVideoId, [moment("One")], elsewhere);

    expect(r.exitCode).toBe(3);
    expect(failureOf(r)._tag).toBe("AnimaticChapterRefusedError");
  });
});

describe("clip-mockup move", () => {
  const seedTwoChapters = async () => {
    const setup = await addChapter(s.lessonVideoId, "Setup");
    const r = await add(
      s.lessonVideoId,
      [moment("One"), moment("Two"), { chapter: "Fix" }, moment("Three")],
      setup
    );
    return {
      rows: r.rows,
      fix: r.rows.find((row) => row.type === "chapter")?.id ?? "",
    };
  };

  it("moves within a Chapter with --before", async () => {
    const { rows } = await seedTwoChapters();

    const r = await run([
      "clip-mockup",
      "move",
      "--before",
      idOf(rows, "One"),
      idOf(rows, "Two"),
    ]);

    expect(r.exitCode).toBe(0);
    expect(await animatic(s.lessonVideoId)).toEqual([
      "# Setup",
      "Two",
      "One",
      "# Fix",
      "Three",
    ]);
  });

  it("moves into another Chapter with --chapter, or --after one of its Clip Mockups", async () => {
    const { rows, fix } = await seedTwoChapters();

    await run(["clip-mockup", "move", "--chapter", fix, idOf(rows, "One")]);
    await run([
      "clip-mockup",
      "move",
      "--after",
      idOf(rows, "Three"),
      idOf(rows, "Two"),
    ]);

    expect(await animatic(s.lessonVideoId)).toEqual([
      "# Setup",
      "# Fix",
      "Three",
      "Two",
      "One",
    ]);
  });

  it("numbers Clip Mockups across the whole Video, never counting a Chapter", async () => {
    await seedTwoChapters();

    const rows = await listWithChapters(s.lessonVideoId);

    expect(rows.map((row) => row.position)).toEqual([null, 1, 2, null, 3]);
  });

  it("refuses a Chapter of another Video", async () => {
    const { rows } = await seedTwoChapters();
    const elsewhere = await addChapter(s.standaloneActiveId, "Elsewhere");

    const r = await run([
      "clip-mockup",
      "move",
      "--chapter",
      elsewhere,
      idOf(rows, "One"),
    ]);

    expect(r.exitCode).toBe(3);
  });

  it("refuses two targets at once", async () => {
    const { rows, fix } = await seedTwoChapters();

    const r = await run([
      "clip-mockup",
      "move",
      "--chapter",
      fix,
      "--before",
      idOf(rows, "Three"),
      idOf(rows, "One"),
    ]);

    expect(r.exitCode).toBe(3);
  });
});

describe("chapter delete", () => {
  it("hands the Chapter's Clip Mockups to the Chapter above", async () => {
    const setup = await addChapter(s.lessonVideoId, "Setup");
    const r = await add(
      s.lessonVideoId,
      [moment("One"), { chapter: "Fix" }, moment("Two")],
      setup
    );
    const fix = r.rows.find((row) => row.type === "chapter")?.id ?? "";

    const deleted = await run(["chapter", "delete", fix]);

    expect(deleted.exitCode).toBe(0);
    expect(await animatic(s.lessonVideoId)).toEqual(["# Setup", "One", "Two"]);
  });

  it("refuses to archive a Video's only Chapter while it holds Clip Mockups", async () => {
    const setup = await addChapter(s.lessonVideoId, "Setup");
    await add(s.lessonVideoId, [moment("One")], setup);

    const r = await run(["chapter", "delete", setup]);

    expect(r.exitCode).toBe(3);
    expect(await animatic(s.lessonVideoId)).toEqual(["# Setup", "One"]);
  });
});

describe("clip-mockup-comment add --chapter", () => {
  it("pins a comment to a Chapter", async () => {
    const setup = await addChapter(s.lessonVideoId, "Setup");

    const r = await run([
      "clip-mockup-comment",
      "add",
      "--chapter",
      setup,
      "--body",
      "Film this last.",
    ]);

    expect(r.exitCode).toBe(0);
    expect(one<{ chapterId: string }>(r.stdout).chapterId).toBe(setup);
  });
});

describe("the retired clip-mockup-chapter noun", () => {
  it("is refused with exit 3, pointing at cvm chapter and --chapter", async () => {
    const r = await run(["clip-mockup-chapter", "list", "--video", "v"]);

    expect(r.exitCode).toBe(3);
    expect(r.stderr).toContain("cvm chapter");
    expect(r.stderr).toContain("--chapter");
  });
});
