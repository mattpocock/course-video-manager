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
import { Effect, Layer } from "effect";
import * as schema from "@cvm/core/db/schema";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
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
import { ActingUser } from "@cvm/core/services/acting-user";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let s: WriteSeed;
let frames: ReturnType<typeof makeTempClipMockupDir>;
let sourceDir: string;
const speech = fakeSpeech();

interface Row {
  type?: "chapter" | "clipMockup";
  id: string;
  line?: string;
  name?: string;
  chapterId?: string | null;
  position?: number | null;
  timelinePosition: number;
}

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  run = makeClipMockupRun(testDb, speech);
  frames = makeTempClipMockupDir();
  sourceDir = nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), "cvm-cmac-src-"));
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
  vi.stubEnv(LOCAL_MACHINE_ENV_KEY, "true");
});

const moment = (line: string) => {
  const image = nodePath.join(sourceDir, `${line}.png`);
  nodeFs.writeFileSync(image, "PNG-BYTES");
  return { say: line, image };
};

const insertClip = (
  videoId: string,
  text: string,
  beforeItemId: string | null = null
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const clips = yield* ClipOperationsService;
      const clip = yield* clips.createClip({
        videoId,
        videoFilename: "x.mp4",
        sourceStartTime: 0,
        sourceEndTime: 1,
        text,
        transcriptWords: [],
        beforeItemId,
      });
      return clip.id;
    }).pipe(
      Effect.provide(
        ClipOperationsService.Default.pipe(
          Layer.provide(
            Layer.succeed(DrizzleService, DrizzleService.make(testDb))
          )
        )
      ),
      Effect.provide(ActingUser.test)
    )
  );

const insertChapter = async (videoId: string, order: string, name: string) => {
  const [row] = await testDb
    .insert(schema.chapters)
    .values({ videoId, name, order })
    .returning();
  return row?.id ?? "";
};

const seedTimeline = async (videoId = s.lessonVideoId) => ({
  setup: await insertChapter(videoId, "a0", "Setup"),
  c1: await insertClip(videoId, "c1"),
  c2: await insertClip(videoId, "c2"),
  fix: await insertChapter(videoId, "a5", "Fix"),
  c3: await insertClip(videoId, "c3"),
});

const rowsOf = <T>(stdout: string): T[] => ndjson(stdout) as T[];

const add = async (entries: ReadonlyArray<unknown>, flags: string[] = []) => {
  const r = await run([...addArgv(s.lessonVideoId, entries), ...flags]);
  return { ...r, rows: r.exitCode === 0 ? rowsOf<Row>(r.stdout) : [] };
};

const timeline = async () => {
  const [clips, chapters, mockups] = await Promise.all([
    testDb.query.clips.findMany({
      where: (t, { eq, and }) =>
        and(eq(t.videoId, s.lessonVideoId), eq(t.archived, false)),
    }),
    testDb.query.chapters.findMany({
      where: (t, { eq, and }) =>
        and(eq(t.videoId, s.lessonVideoId), eq(t.archived, false)),
    }),
    testDb.query.clipMockups.findMany({
      where: (t, { eq, and }) =>
        and(eq(t.videoId, s.lessonVideoId), eq(t.archived, false)),
    }),
  ]);
  return [
    ...clips.map((c) => ({ order: c.order, label: c.text })),
    ...chapters.map((c) => ({ order: c.order, label: `# ${c.name}` })),
    ...mockups.map((m) => ({ order: m.order, label: m.line })),
  ]
    .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0))
    .map((item) => item.label);
};

const list = async (...flags: string[]) =>
  rowsOf<Row>(
    (await run(["clip-mockup", "list", "--video", s.lessonVideoId, ...flags]))
      .stdout
  );

const idOf = (row: Row | undefined) => row?.id ?? "";

describe("clip-mockup add --before / --after", () => {
  it("lands a run, in file order, right before or right after a Clip", async () => {
    const t = await seedTimeline();

    const before = await add([moment("A"), moment("B")], ["--before", t.c2]);
    const after = await add([moment("C")], ["--after", t.c2]);

    expect(before.exitCode).toBe(0);
    expect(after.exitCode).toBe(0);
    expect(after.rows[0]?.chapterId).toBe(t.setup);
    expect(await timeline()).toEqual([
      "# Setup",
      "c1",
      "A",
      "B",
      "c2",
      "C",
      "# Fix",
      "c3",
    ]);
  });

  it("lands right before or right after another Clip Mockup", async () => {
    const t = await seedTimeline();
    const [a] = (await add([moment("A")], ["--after", t.c1])).rows;

    await add([moment("Before A")], ["--before", idOf(a)]);
    await add([moment("After A")], ["--after", idOf(a)]);

    expect(await timeline()).toEqual([
      "# Setup",
      "c1",
      "Before A",
      "A",
      "After A",
      "c2",
      "# Fix",
      "c3",
    ]);
  });

  it("--after a Chapter opens it; --before a Chapter ends the Chapter above", async () => {
    const t = await seedTimeline();

    const opening = await add([moment("A")], ["--after", t.fix]);
    await add([moment("B")], ["--before", t.fix]);

    expect(opening.rows[0]?.chapterId).toBe(t.fix);
    expect(await timeline()).toEqual([
      "# Setup",
      "c1",
      "c2",
      "B",
      "# Fix",
      "A",
      "c3",
    ]);
  });

  it("opens a batch's Chapter entries where the run lands", async () => {
    const t = await seedTimeline();

    const r = await add(
      [moment("A"), { chapter: "Mid" }, moment("B")],
      ["--after", t.c1]
    );

    expect(r.rows.map((row) => row.type)).toEqual([
      "clipMockup",
      "chapter",
      "clipMockup",
    ]);
    expect(await timeline()).toEqual([
      "# Setup",
      "c1",
      "A",
      "# Mid",
      "B",
      "c2",
      "# Fix",
      "c3",
    ]);
  });

  it("appends at the end of the Video with no placement, and --chapter after the Chapter's last Clip", async () => {
    const t = await seedTimeline();

    await add([moment("End")]);
    await add([moment("Setup end")], ["--chapter", t.setup]);

    expect(await timeline()).toEqual([
      "# Setup",
      "c1",
      "c2",
      "Setup end",
      "# Fix",
      "c3",
      "End",
    ]);
  });

  it("refuses any two placements at once (exit 3), writing nothing", async () => {
    const t = await seedTimeline();

    const results = [
      await add([moment("A")], ["--before", t.c1, "--after", t.c2]),
      await add([moment("A")], ["--before", t.c1, "--chapter", t.fix]),
      await add([moment("A")], ["--after", t.c1, "--chapter", t.fix]),
    ];

    for (const r of results) {
      expect(r.exitCode).toBe(3);
      expect(failureOf(r).message).toMatch(
        /one of --before, --after or --chapter/
      );
    }
    expect(await timeline()).not.toContain("A");
  });

  it("refuses an unknown anchor, or one on another Video, as not found", async () => {
    await seedTimeline();
    const elsewhere = await seedTimeline(s.standaloneActiveId);

    const unknown = await add([moment("A")], ["--before", crypto.randomUUID()]);
    const foreign = await add([moment("A")], ["--after", elsewhere.c1]);

    expect(unknown.exitCode).toBe(2);
    expect(foreign.exitCode).toBe(2);
    expect(await timeline()).not.toContain("A");
  });
});

describe("clip-mockup move", () => {
  it("moves a Clip Mockup between two filmed Clips", async () => {
    const t = await seedTimeline();
    const [a] = (await add([moment("A")])).rows;

    const r = await run(["clip-mockup", "move", "--after", t.c1, idOf(a)]);

    expect(r.exitCode).toBe(0);
    expect(one<Row>(r.stdout).chapterId).toBe(t.setup);
    expect(await timeline()).toEqual([
      "# Setup",
      "c1",
      "A",
      "c2",
      "# Fix",
      "c3",
    ]);
  });

  it("moves before a Clip, and refuses a Clip of another Video", async () => {
    const t = await seedTimeline();
    const elsewhere = await seedTimeline(s.standaloneActiveId);
    const [a] = (await add([moment("A")])).rows;

    await run(["clip-mockup", "move", "--before", t.c3, idOf(a)]);
    const foreign = await run([
      "clip-mockup",
      "move",
      "--before",
      elsewhere.c1,
      idOf(a),
    ]);

    expect(foreign.exitCode).toBe(2);
    expect(await timeline()).toEqual([
      "# Setup",
      "c1",
      "c2",
      "# Fix",
      "A",
      "c3",
    ]);
  });
});

describe("clip-mockup list", () => {
  it("gives each row its timeline position, counted over Clips, Chapters and Clip Mockups", async () => {
    const t = await seedTimeline();
    await add([moment("A")], ["--after", t.c1]);
    await add([moment("B")]);

    const bare = await list();
    const withChapters = await list("--with-chapters");

    expect(bare.map((r) => [r.line, r.timelinePosition])).toEqual([
      ["A", 3],
      ["B", 7],
    ]);
    expect(
      withChapters.map((r) => [
        r.line ?? `# ${r.name}`,
        r.position,
        r.timelinePosition,
      ])
    ).toEqual([
      ["# Setup", null, 1],
      ["A", 1, 3],
      ["# Fix", null, 5],
      ["B", 2, 7],
    ]);
  });
});

describe("--at", () => {
  it("--at 14 addresses the 14th active Clip Mockup in timeline order, never counting a Clip", async () => {
    await seedTimeline();
    const lines = Array.from({ length: 16 }, (_, i) => `M${i + 1}`);
    const rows = (await add(lines.map(moment))).rows;
    await insertClip(s.lessonVideoId, "between", idOf(rows[5]));
    await run(["clip-mockup", "delete", idOf(rows[0])]);

    const r = await run([
      "clip-mockup",
      "delete",
      "--video",
      s.lessonVideoId,
      "--at",
      "14",
    ]);

    expect(r.exitCode).toBe(0);
    expect(one<Row>(r.stdout).line).toBe("M15");
  });
});
