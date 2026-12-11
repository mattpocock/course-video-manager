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
import { createDirectClipService } from "@/test-utils/direct-clip-service";
import { DrizzleService } from "@/services/drizzle-service.server";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { LOCAL_MACHINE_ENV_KEY } from "./env";
import {
  makeTempClipMockupDir,
  ndjson,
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

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  run = makeClipMockupRun(testDb, fakeSpeech());
  frames = makeTempClipMockupDir();
  sourceDir = nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), "cvm-cmed-src-"));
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

const listedRow = (row: unknown) => {
  if (
    typeof row === "object" &&
    row !== null &&
    "id" in row &&
    "line" in row &&
    typeof row.id === "string" &&
    typeof row.line === "string"
  ) {
    return { id: row.id, line: row.line };
  }
  throw new Error("not a listed Clip Mockup");
};

const list = async () =>
  ndjson(
    (await run(["clip-mockup", "list", "--video", s.lessonVideoId])).stdout
  ).map(listedRow);

describe("a Clip Mockup deleted in the editor", () => {
  it("leaves `cvm clip-mockup list`, and comes back on undo", async () => {
    const added = await run(
      addArgv(s.lessonVideoId, [moment("One"), moment("Two")])
    );
    expect(added.exitCode).toBe(0);
    const before = await list();
    const two = before.filter((row) => row.line === "Two");
    const editor = createDirectClipService(DrizzleService.make(testDb));

    await editor.archiveClipMockups(two.map((row) => row.id));
    expect(await list()).toEqual(before.filter((row) => row.line === "One"));

    await editor.unarchiveClipMockups(two.map((row) => row.id));
    expect(await list()).toEqual(before);
  });
});
