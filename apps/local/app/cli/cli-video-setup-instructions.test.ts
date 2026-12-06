import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import * as schema from "@/db/schema";
import {
  buildWriteLayer,
  makeRun,
  ndjson,
  one,
  seedWrite,
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  run = makeRun(buildWriteLayer(testDb));
});

let s: WriteSeed;
beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
});

const giveOldScript = (videoId: string, script: string) =>
  testDb
    .update(schema.videos)
    .set({ script })
    .where(eq(schema.videos.id, videoId));

type VideoOut = Record<string, unknown>;

describe("video update --setup-instructions", () => {
  it("writes the Setup Instructions and video get reads them back", async () => {
    const updated = await run([
      "video",
      "update",
      "--setup-instructions",
      "- [ ] Open the editor",
      s.lessonVideoId,
    ]);

    expect(updated.exitCode).toBe(0);
    expect(one<VideoOut>(updated.stdout).setupInstructions).toBe(
      "- [ ] Open the editor"
    );
    const got = one<VideoOut>(
      (await run(["video", "get", s.lessonVideoId])).stdout
    );
    expect(got.setupInstructions).toBe("- [ ] Open the editor");
  });

  it("--setup-instructions-file reads them from a file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cvm-setup-"));
    const file = join(dir, "setup.md");
    writeFileSync(file, "- [ ] Clear the desk\n- [ ] Mic on\n", "utf8");

    const updated = await run([
      "video",
      "update",
      "--setup-instructions-file",
      file,
      s.lessonVideoId,
    ]);

    expect(updated.exitCode).toBe(0);
    expect(one<VideoOut>(updated.stdout).setupInstructions).toBe(
      "- [ ] Clear the desk\n- [ ] Mic on\n"
    );
  });

  it("refuses both --setup-instructions and --setup-instructions-file", async () => {
    const refused = await run([
      "video",
      "update",
      "--setup-instructions",
      "x",
      "--setup-instructions-file",
      "/tmp/does-not-matter.md",
      s.lessonVideoId,
    ]);

    expect(refused.exitCode).toBe(3);
    expect(refused.stdout).toBe("");
  });

  it("leaves the Old Script untouched", async () => {
    await giveOldScript(s.lessonVideoId, "INT. DESK - DAY");

    await run([
      "video",
      "update",
      "--setup-instructions",
      "- [ ] Mic on",
      s.lessonVideoId,
    ]);

    const [row] = await testDb
      .select({ script: schema.videos.script })
      .from(schema.videos)
      .where(eq(schema.videos.id, s.lessonVideoId));
    expect(row?.script).toBe("INT. DESK - DAY");
  });
});

describe("the retired Script flags and verb", () => {
  it.each([
    [["--script", "new text"]],
    [["--script-file", "/tmp/does-not-matter.md"]],
  ])("video update %j refuses with exit 3 and a pointer", async (flag) => {
    await giveOldScript(s.lessonVideoId, "INT. DESK - DAY");

    const refused = await run(["video", "update", ...flag, s.lessonVideoId]);

    expect(refused.exitCode).toBe(3);
    expect(refused.stdout).toBe("");
    expect(refused.stderr).toContain("--setup-instructions");
    const [row] = await testDb
      .select({ script: schema.videos.script })
      .from(schema.videos)
      .where(eq(schema.videos.id, s.lessonVideoId));
    expect(row?.script).toBe("INT. DESK - DAY");
  });

  it("video script refuses with exit 3 and a pointer", async () => {
    const refused = await run(["video", "script", s.lessonVideoId]);

    expect(refused.exitCode).toBe(3);
    expect(refused.stdout).toBe("");
    expect(refused.stderr).toContain("--setup-instructions");
    expect(refused.stderr).toContain("cvm video get");
  });
});

describe("video get and the Old Script", () => {
  it("shows a Video's Old Script, labelled", async () => {
    await giveOldScript(s.lessonVideoId, "INT. DESK - DAY");

    const got = one<VideoOut>(
      (await run(["video", "get", s.lessonVideoId])).stdout
    );

    expect(got.oldScript).toBe("INT. DESK - DAY");
    expect(got).not.toHaveProperty("script");
  });

  it("video list labels a Standalone Video's Old Script the same way", async () => {
    await giveOldScript(s.standaloneActiveId, "INT. DESK - DAY");

    const video = ndjson((await run(["video", "list"])).stdout).find(
      (row) =>
        typeof row === "object" &&
        row !== null &&
        "id" in row &&
        row.id === s.standaloneActiveId
    );
    expect(video).toMatchObject({ oldScript: "INT. DESK - DAY" });
    expect(video).not.toHaveProperty("script");
  });

  it("shows nothing extra for a Video without one", async () => {
    const got = one<VideoOut>(
      (await run(["video", "get", s.lessonVideoId])).stdout
    );

    expect(got).not.toHaveProperty("oldScript");
    expect(got).not.toHaveProperty("script");
  });
});
