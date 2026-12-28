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
  stderrError,
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";
import * as schema from "@/db/schema";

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

const insertOne = async <T>(rows: Promise<T[]>): Promise<T> => {
  const [row] = await rows;
  if (row === undefined) throw new Error("no row returned");
  return row;
};

const giveAnimatic = async (videoId: string, archivedFlags: boolean[]) => {
  const chapter = await insertOne(
    testDb
      .insert(schema.chapters)
      .values({ videoId, name: "Intro", order: "a0" })
      .returning()
  );
  if (archivedFlags.length > 0) {
    await testDb.insert(schema.clipMockups).values(
      archivedFlags.map((archived, index) => ({
        videoId,
        chapterId: chapter.id,
        line: `line ${index}`,
        imagePath: `${index}.png`,
        order: `a${index}`,
        archived,
      }))
    );
  }
  return chapter;
};

const mockupsOf = (videoId: string) =>
  testDb.query.clipMockups.findMany({
    where: (m, { eq }) => eq(m.videoId, videoId),
  });

describe("video clear-animatic", () => {
  it("archives every active Clip Mockup and reports how many", async () => {
    const chapter = await giveAnimatic(s.lessonVideoId, [false, false, true]);

    const { exitCode, stdout, stderr } = await run([
      "video",
      "clear-animatic",
      s.lessonVideoId,
    ]);

    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(one(stdout)).toEqual({ videoId: s.lessonVideoId, archived: 2 });
    const rows = await mockupsOf(s.lessonVideoId);
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.archived)).toBe(true);
    const after = await testDb.query.chapters.findFirst({
      where: (c, { eq }) => eq(c.id, chapter.id),
    });
    expect(after?.archived).toBe(false);
  });

  it("reports 0 for a Video with no active Clip Mockups", async () => {
    await giveAnimatic(s.lessonVideoId, []);

    const { exitCode, stdout } = await run([
      "video",
      "clear-animatic",
      s.lessonVideoId,
    ]);

    expect(exitCode).toBe(0);
    expect(one(stdout)).toEqual({ videoId: s.lessonVideoId, archived: 0 });
  });

  it("an unknown id => NotFoundError(video), exit 2", async () => {
    const { exitCode, stderr } = await run([
      "video",
      "clear-animatic",
      "vid_missing",
    ]);
    expect(exitCode).toBe(2);
    expect(stderrError<{ entity: string }>(stderr).entity).toBe("video");
  });

  it("refuses a Commit's Video with no Draft copy, archiving nothing", async () => {
    const oldCourse = await insertOne(
      testDb
        .insert(schema.courses)
        .values({ name: "Frozen", slug: "frozen-course" })
        .returning()
    );
    await testDb
      .insert(schema.commits)
      .values({ repoId: oldCourse.id, name: "" });
    const oldCommit = await insertOne(
      testDb
        .insert(schema.commits)
        .values({ repoId: oldCourse.id, name: "v1", commitState: "published" })
        .returning()
    );
    const oldSection = await insertOne(
      testDb
        .insert(schema.sections)
        .values({ commitId: oldCommit.id, title: "01-old", order: 1 })
        .returning()
    );
    const oldLesson = await insertOne(
      testDb
        .insert(schema.lessons)
        .values({ sectionId: oldSection.id, title: "Old One", order: 1 })
        .returning()
    );
    const oldVideo = await insertOne(
      testDb
        .insert(schema.videos)
        .values({
          lessonId: oldLesson.id,
          title: "frozen.mp4",
          originalFootagePath: "f.mp4",
        })
        .returning()
    );
    await giveAnimatic(oldVideo.id, [false]);

    const { exitCode, stdout, stderr } = await run([
      "video",
      "clear-animatic",
      oldVideo.id,
    ]);

    expect(exitCode).not.toBe(0);
    expect(stdout).toBe("");
    expect(stderrError<{ _tag: string }>(stderr)._tag).toBe(
      "OffTargetBranchError"
    );
    expect((await mockupsOf(oldVideo.id)).map((m) => m.archived)).toEqual([
      false,
    ]);
  });

  it("refuses a Commit's Video id, never redirecting it to the Draft copy", async () => {
    await giveAnimatic(s.lessonVideoId, [false]);
    expect(
      (
        await run([
          "course",
          "commit",
          "--name",
          "v1.0.0",
          "--description",
          "d",
          s.courseId,
        ])
      ).exitCode
    ).toBe(0);
    const committed = await testDb.query.videos.findFirst({
      where: (v, { and, eq, ne }) =>
        and(eq(v.lineageId, s.lessonVideoLineageId), ne(v.id, s.lessonVideoId)),
    });
    if (committed === undefined) throw new Error("no committed copy");

    const { exitCode, stderr } = await run([
      "video",
      "clear-animatic",
      committed.id,
    ]);

    expect(exitCode).not.toBe(0);
    expect(stderrError<{ _tag: string }>(stderr)._tag).toBe("NotDraftError");
    expect((await mockupsOf(s.lessonVideoId)).map((m) => m.archived)).toEqual([
      false,
    ]);
  });

  it("resolves the stable lineageId to the Draft's Video", async () => {
    await giveAnimatic(s.lessonVideoId, [false]);

    const { exitCode, stdout } = await run([
      "video",
      "clear-animatic",
      s.lessonVideoLineageId,
    ]);

    expect(exitCode).toBe(0);
    expect(one(stdout)).toEqual({ videoId: s.lessonVideoId, archived: 1 });
  });
});
