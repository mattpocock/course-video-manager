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
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { LOCAL_MACHINE_ENV_KEY } from "./env";
import {
  makeTempClipMockupDir,
  ndjson,
  one,
  seedWrite,
  type RunResult,
  type WriteSeed,
  stderrError,
} from "./cli-write-test-harness";
import {
  addArgv,
  fakeSpeech,
  makeClipMockupRun,
  updateArgv,
} from "./cli-clip-mockup-test-harness";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let s: WriteSeed;
let frames: ReturnType<typeof makeTempClipMockupDir>;
let sourceDir: string;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  run = makeClipMockupRun(testDb, fakeSpeech());
  frames = makeTempClipMockupDir();
  sourceDir = nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), "cvm-rev-src-"));
  vi.stubEnv(LOCAL_MACHINE_ENV_KEY, "true");
});

afterAll(() => {
  frames.cleanup();
  nodeFs.rmSync(sourceDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
});

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("no row");
  return row;
};

const seedBeat = async () =>
  only(
    await testDb
      .insert(schema.beats)
      .values({
        videoId: s.standaloneActiveId,
        kind: "definition",
        title: "Beat",
        order: "a0",
      })
      .returning()
  ).id;

const seedChapter = async () =>
  only(
    await testDb
      .insert(schema.chapters)
      .values({ videoId: s.standaloneActiveId, name: "Intro", order: "a0" })
      .returning()
  ).id;

const seedDeliverable = async () =>
  only(
    await testDb
      .insert(schema.deliverables)
      .values({ title: "Deliverable", date: "2026-12-01" })
      .returning()
  ).id;

let imageCount = 0;
const seedClipMockup = async () => {
  const image = nodePath.join(sourceDir, `frame-${imageCount++}.png`);
  nodeFs.writeFileSync(image, "PNG-BYTES");
  const added = await run(
    addArgv(s.standaloneActiveId, [{ say: "First line", image }])
  );
  expect(added.exitCode).toBe(0);
  const row = only(ndjson(added.stdout));
  if (typeof row === "object" && row !== null && "id" in row) {
    return String(row.id);
  }
  throw new Error("add printed no id");
};

const rowOf = {
  beat: async (id: string) =>
    only(
      await testDb.select().from(schema.beats).where(eq(schema.beats.id, id))
    ),
  pitch: async (id: string) =>
    only(
      await testDb
        .select()
        .from(schema.pitches)
        .where(eq(schema.pitches.id, id))
    ),
  deliverable: async (id: string) =>
    only(
      await testDb
        .select()
        .from(schema.deliverables)
        .where(eq(schema.deliverables.id, id))
    ),
  chapter: async (id: string) =>
    only(
      await testDb
        .select()
        .from(schema.chapters)
        .where(eq(schema.chapters.id, id))
    ),
  clipMockup: async (id: string) =>
    only(
      await testDb
        .select()
        .from(schema.clipMockups)
        .where(eq(schema.clipMockups.id, id))
    ),
};

interface Noun {
  readonly noun: "beat" | "chapter" | "pitch" | "deliverable" | "clipMockup";
  readonly seed: () => Promise<string>;
  readonly update: (id: string, value: string, rev?: number) => string[];
  readonly field: (row: Record<string, unknown>) => unknown;
  readonly printed: (stdout: string) => unknown;
}

const flagged = (rev: number | undefined) =>
  rev === undefined ? [] : ["--expected-rev", String(rev)];

const NOUNS: readonly Noun[] = [
  {
    noun: "beat",
    seed: seedBeat,
    update: (id, value, rev) => [
      "beat",
      "update",
      ...flagged(rev),
      "--title",
      value,
      id,
    ],
    field: (row) => row.title,
    printed: one,
  },
  {
    noun: "chapter",
    seed: seedChapter,
    update: (id, value, rev) => [
      "chapter",
      "update",
      ...flagged(rev),
      "--title",
      value,
      id,
    ],
    field: (row) => row.name,
    printed: one,
  },
  {
    noun: "pitch",
    seed: async () => s.pitchActiveId,
    update: (id, value, rev) => [
      "pitch",
      "update",
      ...flagged(rev),
      "--title",
      value,
      id,
    ],
    field: (row) => row.title,
    printed: one,
  },
  {
    noun: "deliverable",
    seed: seedDeliverable,
    update: (id, value, rev) => [
      "deliverable",
      "update",
      ...flagged(rev),
      "--title",
      value,
      id,
    ],
    field: (row) => row.title,
    printed: one,
  },
  {
    noun: "clipMockup",
    seed: seedClipMockup,
    update: (id, value, rev) => [
      ...updateArgv([{ id, say: value }]),
      ...flagged(rev),
    ],
    field: (row) => row.line,
    printed: (stdout) => only(ndjson(stdout)),
  },
];

describe.each(NOUNS)(
  "cvm $noun update",
  ({ noun, seed, update, field, printed }) => {
    it("a fresh --expected-rev write lands and prints the next Rev", async () => {
      const id = await seed();

      const first = await run(update(id, "one", 0));
      const second = await run(update(id, "two", 1));

      expect(first.exitCode).toBe(0);
      expect(printed(first.stdout)).toMatchObject({ rev: 1 });
      expect(second.exitCode).toBe(0);
      expect(printed(second.stdout)).toMatchObject({ rev: 2 });
      expect(field(await rowOf[noun](id))).toBe("two");
    });

    it("a stale --expected-rev write exits 8 and writes nothing", async () => {
      const id = await seed();
      expect((await run(update(id, "theirs"))).exitCode).toBe(0);

      const stale = await run(update(id, "mine", 0));

      expect(stale.exitCode).toBe(8);
      expect(stale.stdout).toBe("");
      expect(stderrError(stale.stderr)).toMatchObject({
        _tag: "StaleWriteError",
        noun,
        id,
        expectedRev: 0,
        currentRev: 1,
      });
      const after = await rowOf[noun](id);
      expect(field(after)).toBe("theirs");
      expect(after).toMatchObject({ rev: 1 });
    });

    it("a write without --expected-rev still bumps the Rev", async () => {
      const id = await seed();

      const first = await run(update(id, "one"));
      const second = await run(update(id, "two"));

      expect(printed(first.stdout)).toMatchObject({ rev: 1 });
      expect(printed(second.stdout)).toMatchObject({ rev: 2 });
    });
  }
);

describe("cvm clip-mockup update of several entries", () => {
  it("checks each entry's own expectedRev, and lands none when one is stale", async () => {
    const a = await seedClipMockup();
    const b = await seedClipMockup();
    expect((await run(updateArgv([{ id: b, say: "theirs" }]))).exitCode).toBe(
      0
    );

    const stale = await run(
      updateArgv([
        { id: a, say: "mine", expectedRev: 0 },
        { id: b, say: "mine", expectedRev: 0 },
      ])
    );

    expect(stale.exitCode).toBe(8);
    expect(await rowOf.clipMockup(a)).toMatchObject({
      line: "First line",
      rev: 0,
    });
    expect(await rowOf.clipMockup(b)).toMatchObject({ line: "theirs", rev: 1 });
  });

  it("refuses --expected-rev with more than one entry", async () => {
    const a = await seedClipMockup();
    const b = await seedClipMockup();

    const refused = await run([
      ...updateArgv([
        { id: a, say: "x" },
        { id: b, say: "y" },
      ]),
      "--expected-rev",
      "0",
    ]);

    expect(refused.exitCode).toBe(3);
  });
});

describe("moves and archive leave the Rev alone", () => {
  it("a Beat move keeps an --expected-rev from before it valid", async () => {
    const id = await seedBeat();

    const moved = await run([
      "beat",
      "move",
      "--video",
      s.standaloneArchivedId,
      id,
    ]);
    const saved = await run([
      "beat",
      "update",
      "--expected-rev",
      "0",
      "--title",
      "t",
      id,
    ]);

    expect(moved.exitCode).toBe(0);
    expect(saved.exitCode).toBe(0);
  });
});

describe("a Chapter's moves and archive leave its Rev alone", () => {
  it("a Chapter move keeps an --expected-rev from before it valid", async () => {
    const id = await seedChapter();
    const later = only(
      await testDb
        .insert(schema.chapters)
        .values({ videoId: s.standaloneActiveId, name: "Later", order: "a1" })
        .returning()
    ).id;

    const moved = await run(["chapter", "move", "--after", later, id]);
    const saved = await run([
      "chapter",
      "update",
      "--expected-rev",
      "0",
      "--title",
      "Renamed",
      id,
    ]);

    expect(moved.exitCode).toBe(0);
    expect(saved.exitCode).toBe(0);
    expect(await rowOf.chapter(id)).toMatchObject({ name: "Renamed", rev: 1 });
  });

  it("a Chapter archive leaves its Rev where it was", async () => {
    const id = await seedChapter();

    const archived = await run(["chapter", "delete", id]);

    expect(archived.exitCode).toBe(0);
    expect(await rowOf.chapter(id)).toMatchObject({ archived: true, rev: 0 });
  });
});
