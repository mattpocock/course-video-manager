import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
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
  buildWriteLayer,
  makeRun,
  makeTempVideoFilesDir,
  ndjson,
  one,
  seedWrite,
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";
import { readEnv } from "@/packages/env";
import * as schema from "@/db/schema";
import { videoFileRowPath } from "@/services/video-files";

// ===========================================================================
// cvm file: list / add / get / delete
//
// These verbs touch the DISK rather than the database, so the suite points
// VIDEO_FILES_DIR at a temp dir (buildProgram provides the real FileSystem —
// without it these tests would write into the repo's own ./video-files).
//
// Touching the disk is also what makes them LOCAL-ONLY, so the suite declares
// the machine local the way the author's .env does. Every assertion below is
// therefore about the author's machine; the refusals live in
// ./cli-local-only.test.ts.
// ===========================================================================

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let videoFiles: ReturnType<typeof makeTempVideoFilesDir>;
let sourceDir: string;
const originalLocalMachine = readEnv(LOCAL_MACHINE_ENV_KEY);

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
  run = makeRun(buildWriteLayer(testDb));
  videoFiles = makeTempVideoFilesDir();
  sourceDir = nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), "cvm-file-src-"));
  process.env[LOCAL_MACHINE_ENV_KEY] = "true";
});

afterAll(() => {
  videoFiles.cleanup();
  nodeFs.rmSync(sourceDir, { recursive: true, force: true });
  if (originalLocalMachine === undefined) {
    delete process.env[LOCAL_MACHINE_ENV_KEY];
  } else {
    process.env[LOCAL_MACHINE_ENV_KEY] = originalLocalMachine;
  }
});

let s: WriteSeed;
beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
  nodeFs.rmSync(videoFiles.dir, { recursive: true, force: true });
  nodeFs.mkdirSync(videoFiles.dir, { recursive: true });
});

interface Entry {
  path: string;
  size: number;
  defaultEnabled: boolean;
}

/** Write a local file for `cvm file add` to copy in, returning its path. */
const source = (name: string, contents: string): string => {
  const full = nodePath.join(sourceDir, name);
  nodeFs.mkdirSync(nodePath.dirname(full), { recursive: true });
  nodeFs.writeFileSync(full, contents);
  return full;
};

/** Read a file straight off disk, bypassing the CLI. */
const onDisk = (lineageId: string, relativePath: string): string =>
  nodeFs.readFileSync(
    nodePath.join(videoFiles.dir, lineageId, relativePath),
    "utf8"
  );

describe("file list", () => {
  it("lists nested files as NDJSON, sorted by relative path", async () => {
    await run([
      "file",
      "add",
      "--video",
      s.standaloneActiveId,
      source("top.md", "a"),
    ]);
    await run([
      "file",
      "add",
      "--video",
      s.standaloneActiveId,
      "--as",
      "notes/snippet.md",
      source("scratch.md", "bb"),
    ]);

    const r = await run(["file", "list", "--video", s.standaloneActiveId]);

    expect(r.exitCode).toBe(0);
    expect(ndjson(r.stdout)).toEqual([
      { path: "notes/snippet.md", size: 2, defaultEnabled: true },
      { path: "top.md", size: 1, defaultEnabled: true },
    ]);
  });

  it("works the same for a lesson-connected video", async () => {
    await run([
      "file",
      "add",
      "--video",
      s.lessonVideoId,
      source("lesson-note.md", "x"),
    ]);

    const r = await run(["file", "list", "--video", s.lessonVideoId]);

    expect(ndjson(r.stdout)).toEqual([
      { path: "lesson-note.md", size: 1, defaultEnabled: true },
    ]);
  });

  it("is a not-found (exit 2) for an unknown or archived video", async () => {
    expect((await run(["file", "list", "--video", "nope"])).exitCode).toBe(2);
    expect(
      (await run(["file", "list", "--video", s.standaloneArchivedId])).exitCode
    ).toBe(2);
  });
});

describe("file add", () => {
  it("copies a single file in and echoes one object", async () => {
    const r = await run([
      "file",
      "add",
      "--video",
      s.standaloneActiveId,
      source("notes.md", "hello"),
    ]);

    expect(r.exitCode).toBe(0);
    expect(one<Entry>(r.stdout)).toEqual({
      path: "notes.md",
      size: 5,
      defaultEnabled: true,
    });
    expect(onDisk(s.standaloneActiveLineageId, "notes.md")).toBe("hello");
  });

  it("copies several files and echoes NDJSON", async () => {
    const r = await run([
      "file",
      "add",
      "--video",
      s.standaloneActiveId,
      source("a.ts", "1"),
      source("b.png", "22"),
    ]);

    expect(r.exitCode).toBe(0);
    expect(ndjson(r.stdout)).toEqual([
      { path: "a.ts", size: 1, defaultEnabled: true },
      { path: "b.png", size: 2, defaultEnabled: false },
    ]);
  });

  it("renames with --as, creating parent directories", async () => {
    const r = await run([
      "file",
      "add",
      "--video",
      s.standaloneActiveId,
      "--as",
      "notes/deep/snippet.md",
      source("scratch.md", "body"),
    ]);

    expect(r.exitCode).toBe(0);
    expect(one<Entry>(r.stdout).path).toBe("notes/deep/snippet.md");
    expect(onDisk(s.standaloneActiveLineageId, "notes/deep/snippet.md")).toBe(
      "body"
    );
  });

  it("rejects --as with several sources (exit 3)", async () => {
    const r = await run([
      "file",
      "add",
      "--video",
      s.standaloneActiveId,
      "--as",
      "one.md",
      source("a.md", "1"),
      source("b.md", "2"),
    ]);

    expect(r.exitCode).toBe(3);
    expect(r.stdout).toBe("");
  });

  it("refuses to clobber an existing file unless --force", async () => {
    const first = source("notes.md", "original");
    await run(["file", "add", "--video", s.standaloneActiveId, first]);

    const clash = await run([
      "file",
      "add",
      "--video",
      s.standaloneActiveId,
      source("notes.md", "replacement"),
    ]);
    expect(clash.exitCode).toBe(3);
    expect(onDisk(s.standaloneActiveLineageId, "notes.md")).toBe("original");

    const forced = await run([
      "file",
      "add",
      "--video",
      s.standaloneActiveId,
      "--force",
      source("notes.md", "replacement"),
    ]);
    expect(forced.exitCode).toBe(0);
    expect(onDisk(s.standaloneActiveLineageId, "notes.md")).toBe("replacement");
  });

  it("is invalid input (exit 3) for a missing source or an escaping target", async () => {
    const missing = await run([
      "file",
      "add",
      "--video",
      s.standaloneActiveId,
      nodePath.join(sourceDir, "does-not-exist.md"),
    ]);
    expect(missing.exitCode).toBe(3);

    const escaping = await run([
      "file",
      "add",
      "--video",
      s.standaloneActiveId,
      "--as",
      "../escaped.md",
      source("ok.md", "x"),
    ]);
    expect(escaping.exitCode).toBe(3);
    expect(nodeFs.existsSync(nodePath.join(videoFiles.dir, "escaped.md"))).toBe(
      false
    );
  });
});

describe("file get", () => {
  it("returns a file's contents", async () => {
    await run([
      "file",
      "add",
      "--video",
      s.standaloneActiveId,
      "--as",
      "notes/snippet.md",
      source("scratch.md", "the body"),
    ]);

    const r = await run([
      "file",
      "get",
      "--video",
      s.standaloneActiveId,
      "notes/snippet.md",
    ]);

    expect(r.exitCode).toBe(0);
    expect(one(r.stdout)).toEqual({
      videoId: s.standaloneActiveId,
      path: "notes/snippet.md",
      size: 8,
      defaultEnabled: true,
      content: "the body",
    });
  });

  it("is a not-found (exit 2) for an unknown path", async () => {
    const r = await run([
      "file",
      "get",
      "--video",
      s.standaloneActiveId,
      "nope.md",
    ]);
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBe("");
  });
});

describe("file delete", () => {
  it("really unlinks the file", async () => {
    await run([
      "file",
      "add",
      "--video",
      s.standaloneActiveId,
      "--as",
      "notes/snippet.md",
      source("scratch.md", "x"),
    ]);

    const r = await run([
      "file",
      "delete",
      "--video",
      s.standaloneActiveId,
      "notes/snippet.md",
    ]);

    expect(r.exitCode).toBe(0);
    expect(one(r.stdout)).toEqual({
      videoId: s.standaloneActiveId,
      path: "notes/snippet.md",
      deleted: true,
    });
    expect(
      (await run(["file", "list", "--video", s.standaloneActiveId])).stdout
    ).toBe("");
  });

  it("is a not-found (exit 2) for an unknown path", async () => {
    const r = await run([
      "file",
      "delete",
      "--video",
      s.standaloneActiveId,
      "nope.md",
    ]);
    expect(r.exitCode).toBe(2);
  });

  const addDraftThumbnailFile = async () => {
    await run([
      "file",
      "add",
      "--video",
      s.lessonVideoId,
      "--as",
      "thumbnail-t.png",
      source("thumbnail.png", "png"),
    ]);
    await testDb.insert(schema.thumbnails).values({
      videoId: s.lessonVideoId,
      filePath: videoFileRowPath(s.lessonVideoLineageId, "thumbnail-t.png"),
      layers: { backgroundPhoto: null, diagram: null, cutout: null },
    });
  };

  it("refuses (exit 3) a file a Commit's Thumbnail uses, naming the Commit, and keeps it", async () => {
    await addDraftThumbnailFile();
    const committed = await run([
      "course",
      "commit",
      "--message",
      "first cut",
      s.courseId,
    ]);
    expect(committed.exitCode).toBe(0);

    const r = await run([
      "file",
      "delete",
      "--video",
      s.lessonVideoId,
      "thumbnail-t.png",
    ]);

    expect(r.exitCode).toBe(3);
    expect(JSON.parse(r.stderr)).toMatchObject({
      _tag: "VideoFileInCommitError",
      path: "thumbnail-t.png",
      commitName: "first cut",
    });
    expect(r.stderr).toContain('Commit \\"first cut\\" uses it');
    expect(onDisk(s.lessonVideoLineageId, "thumbnail-t.png")).toBe("png");
  });

  it("still deletes a file only the Draft's Thumbnail uses", async () => {
    await addDraftThumbnailFile();

    const r = await run([
      "file",
      "delete",
      "--video",
      s.lessonVideoId,
      "thumbnail-t.png",
    ]);

    expect(r.exitCode).toBe(0);
  });
});

// E: dropped out of WSL on 2026-10-27 and `cvm file add --force` failed with
// the raw ENODEV. A second Storage Root that is not there stands in for it.
describe("an Offline Storage Root", () => {
  let roots: string | undefined;
  let offline: string;
  beforeEach(() => {
    roots = readEnv("STORAGE_ROOTS");
    offline = `${nodePath.dirname(videoFiles.dir)}-offline-e`;
    process.env.STORAGE_ROOTS = `${roots},${offline}`;
  });
  afterEach(() => {
    process.env.STORAGE_ROOTS = roots;
  });

  it("add (with --force) refuses with the Offline message and writes nothing; list still works", async () => {
    const r = await run([
      "file",
      "add",
      "--video",
      s.standaloneActiveId,
      "--as",
      "writer-notes.md",
      "--force",
      source("writer-notes.md", "x"),
    ]);

    expect(r.exitCode).toBe(4);
    expect(JSON.parse(r.stderr)).toMatchObject({
      _tag: "StorageRootOfflineError",
      root: offline,
    });
    expect(r.stderr).toContain(`Storage Root ${offline} is offline`);
    expect(nodeFs.readdirSync(videoFiles.dir)).toEqual([]);

    const list = await run(["file", "list", "--video", s.standaloneActiveId]);
    expect(list.exitCode).toBe(0);
  });
});
