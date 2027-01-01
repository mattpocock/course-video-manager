import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";
import { copyVideoImpl } from "./db-video-operations.copy.server.js";
import {
  createCourseAndVersion,
  createLesson,
  createSection,
} from "./path-uniqueness-test-helpers.js";
import type { Database } from "./drizzle-service.server.js";
import { mergeTimeline } from "../lib/timeline.js";
import { Effect } from "effect";
import {
  effectiveScenesOf,
  recordingSessionRowCounts,
  seedCvmRecorderClip,
} from "../test-utils/cvm-recorder-clip.js";

let testDb: TestDb;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

async function createVideo(
  overrides: Partial<typeof schema.videos.$inferInsert> = {}
) {
  const [video] = await testDb
    .insert(schema.videos)
    .values({
      title: "problem",
      originalFootagePath: "/tmp/problem.mp4",
      ...overrides,
    })
    .returning();
  return video!;
}

async function getVideo(id: string) {
  return testDb.query.videos.findFirst({
    where: (v, { eq }) => eq(v.id, id),
  });
}

const db = () => testDb as unknown as Database;

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

/** A Clip Mockup row with every not-null column the table demands. */
const mockup = (videoId: string, line: string) => ({
  videoId,
  line,
  imagePath: `${line}.png`,
  audioPath: `${line}.wav`,
  durationSeconds: 1,
});

/**
 * The Video's Animatic as one list: each active Chapter in timeline order,
 * then the active Clip Mockups inside it in their own order.
 */
async function animaticLabels(videoId: string) {
  const mockups = await testDb.query.clipMockups.findMany({
    where: (m, { and, eq }) =>
      and(eq(m.videoId, videoId), eq(m.archived, false)),
  });
  const chapters = await testDb.query.chapters.findMany({
    where: (c, { and, eq }) =>
      and(eq(c.videoId, videoId), eq(c.archived, false)),
  });

  return mergeTimeline({ clips: [], chapters, clipMockups: mockups }).map(
    (item) =>
      item.type === "chapter"
        ? `chapter:${item.data.name}`
        : `mockup:${item.data.line}`
  );
}

describe("copyVideoImpl — renameOld", () => {
  it("renames the source video to '<title> (old)' without archiving it", async () => {
    const source = await createVideo({ title: "problem" });

    const newVideoId = await run(
      copyVideoImpl(db(), {
        sourceVideoId: source.id,
        newTitle: "problem",
        copyClips: false,
        copyScript: false,
        renameOld: true,
      })
    );

    const oldVideo = await getVideo(source.id);
    expect(oldVideo!.title).toBe("problem (old)");
    expect(oldVideo!.archived).toBe(false);

    const newVideo = await getVideo(newVideoId);
    expect(newVideo!.title).toBe("problem");
    expect(newVideo!.archived).toBe(false);
  });

  it("bumps the source Video's Rev when it renames it", async () => {
    const source = await createVideo({ title: "problem" });

    const newVideoId = await run(
      copyVideoImpl(db(), {
        sourceVideoId: source.id,
        newTitle: "problem",
        copyClips: false,
        copyScript: false,
        renameOld: true,
      })
    );

    expect((await getVideo(source.id))?.rev).toBe(1);
    expect((await getVideo(newVideoId))?.rev).toBe(0);
  });

  it("appends (old) suffix even when source already has it", async () => {
    const source = await createVideo({
      title: "problem (old)",
    });

    const newVideoId = await run(
      copyVideoImpl(db(), {
        sourceVideoId: source.id,
        newTitle: "problem",
        copyClips: false,
        copyScript: false,
        renameOld: true,
      })
    );

    const oldVideo = await getVideo(source.id);
    expect(oldVideo!.title).toBe("problem (old) (old)");

    const newVideo = await getVideo(newVideoId);
    expect(newVideo!.title).toBe("problem");
  });

  // The videos above have no lesson, so video_lesson_title_uniq — unique on
  // (lesson_id, title) for non-archived rows — never fires. These cover a
  // video that actually belongs to a lesson.
  async function createLessonId() {
    const { versionId } = await createCourseAndVersion(testDb);
    const section = await createSection(testDb, versionId, "Section", 0);
    const lesson = await createLesson(testDb, section.id, "Lesson", 0);
    return lesson.id;
  }

  it("copies within a lesson when the new video reuses the source's title", async () => {
    const lessonId = await createLessonId();
    const source = await createVideo({ title: "Explainer", lessonId });

    const newVideoId = await run(
      copyVideoImpl(db(), {
        sourceVideoId: source.id,
        newTitle: "Explainer",
        copyClips: false,
        copyScript: false,
        renameOld: true,
      })
    );

    expect((await getVideo(source.id))!.title).toBe("Explainer (old)");
    expect((await getVideo(newVideoId))!.title).toBe("Explainer");
  });

  it("disambiguates the (old) title when the lesson already has one", async () => {
    const lessonId = await createLessonId();
    await createVideo({ title: "Explainer (old)", lessonId });
    const source = await createVideo({ title: "Explainer", lessonId });

    const newVideoId = await run(
      copyVideoImpl(db(), {
        sourceVideoId: source.id,
        newTitle: "Explainer",
        copyClips: false,
        copyScript: false,
        renameOld: true,
      })
    );

    expect((await getVideo(source.id))!.title).toBe("Explainer (old) (2)");
    expect((await getVideo(newVideoId))!.title).toBe("Explainer");
  });

  it("ignores archived siblings when disambiguating the (old) title", async () => {
    const lessonId = await createLessonId();
    await createVideo({
      title: "Explainer (old)",
      lessonId,
      archived: true,
    });
    const source = await createVideo({ title: "Explainer", lessonId });

    await run(
      copyVideoImpl(db(), {
        sourceVideoId: source.id,
        newTitle: "Explainer",
        copyClips: false,
        copyScript: false,
        renameOld: true,
      })
    );

    expect((await getVideo(source.id))!.title).toBe("Explainer (old)");
  });

  it("does not rename the source when renameOld is false", async () => {
    const source = await createVideo({ title: "problem" });

    await run(
      copyVideoImpl(db(), {
        sourceVideoId: source.id,
        newTitle: "problem (copy)",
        copyClips: false,
        copyScript: false,
        renameOld: false,
      })
    );

    const oldVideo = await getVideo(source.id);
    expect(oldVideo!.title).toBe("problem");
  });
});

describe("copyVideoImpl — copyScript", () => {
  it("copies the source script onto the new video when copyScript is true", async () => {
    const source = await createVideo({
      title: "problem",
      script: "INT. TERMINAL - DAY\n\n[improvise the build]",
    });

    const newVideoId = await run(
      copyVideoImpl(db(), {
        sourceVideoId: source.id,
        newTitle: "problem (copy)",
        copyClips: false,
        copyScript: true,
        renameOld: false,
      })
    );

    const newVideo = await getVideo(newVideoId);
    expect(newVideo!.script).toBe(
      "INT. TERMINAL - DAY\n\n[improvise the build]"
    );
  });
});

describe("copyVideoImpl — a Free Video", () => {
  it("starts the copy paid: it is a new Video, not yet released free", async () => {
    const source = await createVideo({ title: "problem", free: true });

    const newVideoId = await run(
      copyVideoImpl(db(), {
        sourceVideoId: source.id,
        newTitle: "problem (copy)",
        copyClips: false,
        copyScript: false,
        renameOld: false,
      })
    );

    expect((await getVideo(newVideoId))?.free).toBe(false);
    expect((await getVideo(source.id))?.free).toBe(true);
  });
});

describe("copyVideoImpl — CVM-recorder Clips", () => {
  it("carries the Recording Session and Scene Override, sharing the session", async () => {
    const source = await createVideo({ recorder: "cvm" });
    await seedCvmRecorderClip(testDb, source.id);
    const before = await recordingSessionRowCounts(testDb);

    const newVideoId = await run(
      copyVideoImpl(db(), {
        sourceVideoId: source.id,
        newTitle: "problem (copy)",
        copyClips: true,
        copyScript: false,
        renameOld: false,
      })
    );

    const scenes = await effectiveScenesOf(testDb, newVideoId);
    expect(scenes).toHaveLength(1);
    expect(scenes).toEqual(await effectiveScenesOf(testDb, source.id));
    expect(await recordingSessionRowCounts(testDb)).toEqual(before);
  });
});

describe("copyVideoImpl — clip mockups", () => {
  it("copies clip mockups in order, excluding archived ones, keeping their shared-space keys", async () => {
    const source = await createVideo({ title: "problem" });

    // Inserted out of `order` on purpose, and with one archived row: the copy
    // must follow `order` and drop the archived one.
    await testDb.insert(schema.clipMockups).values([
      {
        videoId: source.id,
        line: "Second line",
        imagePath: "frame-002.png",
        audioPath: "speech-002.wav",
        durationSeconds: 3.5,
        order: "a2",
      },
      {
        videoId: source.id,
        line: "First line",
        imagePath: "frame-001.png",
        audioPath: "speech-001.wav",
        durationSeconds: 1.25,
        order: "a1",
      },
      {
        videoId: source.id,
        line: "Archived line",
        imagePath: "frame-003.png",
        audioPath: "speech-003.wav",
        durationSeconds: 0.5,
        order: "a3",
        archived: true,
      },
    ]);

    const newVideoId = await run(
      copyVideoImpl(db(), {
        sourceVideoId: source.id,
        newTitle: "problem (copy)",
        copyClips: false,
        copyScript: false,
        renameOld: false,
      })
    );

    const copied = await testDb.query.clipMockups.findMany({
      where: (m, { eq }) => eq(m.videoId, newVideoId),
      orderBy: (m, { asc }) => asc(m.order),
    });

    expect(
      copied.map((m) => ({
        line: m.line,
        imagePath: m.imagePath,
        durationSeconds: m.durationSeconds,
        archived: m.archived,
      }))
    ).toEqual([
      {
        line: "First line",
        imagePath: "frame-001.png",
        durationSeconds: 1.25,
        archived: false,
      },
      {
        line: "Second line",
        imagePath: "frame-002.png",
        durationSeconds: 3.5,
        archived: false,
      },
    ]);

    // Clips, Chapters and Clip Mockups share one key space (ADR 0066, mattpocock/personal-wiki#1048): the
    // copy keeps each key, so each keeps its place among the others.
    expect(copied.map((m) => m.order)).toEqual(["a1", "a2"]);
  });

  it("keeps each Clip Mockup under a copy of the Chapter above it when Clips stay behind, and copies no other Chapter", async () => {
    const source = await createVideo({ title: "problem" });
    const [setup, fix, empty] = await testDb
      .insert(schema.chapters)
      .values([
        { videoId: source.id, name: "Setup", order: "a0" },
        { videoId: source.id, name: "The fix", order: "a1" },
        { videoId: source.id, name: "Empty", order: "a2" },
      ])
      .returning();
    await testDb.insert(schema.clipMockups).values([
      { ...mockup(source.id, "One"), order: "a0V" },
      { ...mockup(source.id, "Two"), order: "a1G" },
      { ...mockup(source.id, "Three"), order: "a1V" },
    ]);
    expect([setup?.name, fix?.name, empty?.name]).toEqual([
      "Setup",
      "The fix",
      "Empty",
    ]);

    const newVideoId = await run(
      copyVideoImpl(db(), {
        sourceVideoId: source.id,
        newTitle: "problem (copy)",
        copyClips: false,
        copyScript: false,
        renameOld: false,
      })
    );

    expect(await animaticLabels(newVideoId)).toEqual([
      "chapter:Setup",
      "mockup:One",
      "chapter:The fix",
      "mockup:Two",
      "mockup:Three",
    ]);
  });
});
