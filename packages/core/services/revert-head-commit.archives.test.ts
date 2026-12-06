import { describe, it, expect } from "vitest";
import { Effect } from "effect";
import { eq } from "drizzle-orm";
import { ClipOperationsService } from "./db-clip-operations.server.js";
import * as schema from "../db/schema.js";
import {
  run,
  only,
  commit,
  revert,
  seedCourse,
  contentOf,
  beatIdsOf,
  chapterIdsOf,
  testDb,
  useRevertTestDb,
} from "./revert-head-commit-test-harness.js";

useRevertTestDb();

const everyRow = async () => {
  const tables = {
    clips: schema.clips,
    clipTranscriptWords: schema.clipTranscriptWords,
    clipWebLinks: schema.clipWebLinks,
    overlays: schema.overlays,
    clipLayers: schema.clipLayers,
    agentSessionEntries: schema.agentSessionEntries,
    chapters: schema.chapters,
    beats: schema.beats,
    clipMockups: schema.clipMockups,
    clipMockupChapters: schema.clipMockupChapters,
    clipMockupComments: schema.clipMockupComments,
    thumbnails: schema.thumbnails,
    learningGoals: schema.learningGoals,
  };
  const rows: { key: string; row: unknown }[] = [];
  for (const [name, table] of Object.entries(tables)) {
    for (const row of await testDb.select().from(table)) {
      rows.push({ key: `${name} ${row.id}`, row });
    }
  }
  for (const row of await testDb.select().from(schema.beatLearningGoals)) {
    rows.push({
      key: `beatLearningGoals ${row.beatId}>${row.learningGoalId}`,
      row,
    });
  }
  for (const row of await testDb.select().from(schema.chapterLearningGoals)) {
    rows.push({
      key: `chapterLearningGoals ${row.chapterId}>${row.learningGoalId}`,
      row,
    });
  }
  return rows;
};

describe("revertHeadCommit keeps what it replaces", () => {
  it("carries a rewritten Video's archived Clips over, still archived, without a duplicate", async () => {
    const seed = await seedCourse();
    await run(
      Effect.flatMap(ClipOperationsService, (svc) =>
        svc.createClip({
          videoId: seed.untouched.id,
          videoFilename: "take.mp4",
          sourceStartTime: 5,
          sourceEndTime: 9,
          text: "an old take",
          transcriptWords: [],
          beforeItemId: null,
        })
      )
    );
    const cut = only(
      await testDb.query.clips.findMany({
        where: (c, { and, eq }) =>
          and(eq(c.videoId, seed.untouched.id), eq(c.text, "an old take")),
      })
    );
    await testDb
      .update(schema.clips)
      .set({ archived: true })
      .where(eq(schema.clips.id, cut.id));
    const v1 = await commit(seed.course.id, "v1");
    const live = only(
      await testDb.query.clips.findMany({
        where: (c, { and, eq }) =>
          and(eq(c.videoId, seed.untouched.id), eq(c.archived, false)),
      })
    );
    await testDb
      .update(schema.clips)
      .set({ archived: true })
      .where(eq(schema.clips.id, live.id));
    await commit(seed.course.id, "v2");

    await run(revert({ courseId: seed.course.id }));

    expect(await contentOf(seed.draft.id)).toEqual(await contentOf(v1.id));
    const clipsNow = await testDb.query.clips.findMany({
      where: (c, { eq }) => eq(c.videoId, seed.untouched.id),
    });
    expect(clipsNow.find((c) => c.id === cut.id)?.archived).toBe(true);
    expect(clipsNow.find((c) => c.id === live.id)?.archived).toBe(true);
    expect(
      clipsNow.filter((c) => c.text === "an old take").map((c) => c.archived)
    ).toEqual([true]);
    expect(clipsNow.filter((c) => !c.archived).map((c) => c.text)).toEqual([
      "hello there",
    ]);
  });

  it("archives everything it replaces in the Draft, and hard-deletes nothing", async () => {
    const seed = await seedCourse();
    const goal = only(
      await testDb
        .insert(schema.learningGoals)
        .values({
          repoVersionId: seed.draft.id,
          lessonId: seed.kept.id,
          title: "Goal",
          order: 1,
        })
        .returning()
    );
    const beat = only(await beatIdsOf(seed.untouched.id));
    await testDb
      .insert(schema.beatLearningGoals)
      .values({ beatId: beat, learningGoalId: goal.id });
    const chapter = only(await chapterIdsOf(seed.untouched.id));
    await testDb
      .insert(schema.chapterLearningGoals)
      .values({ chapterId: chapter, learningGoalId: goal.id });
    const mockupChapter = only(
      await testDb
        .insert(schema.clipMockupChapters)
        .values({ videoId: seed.untouched.id, name: "Part", order: "a1" })
        .returning()
    );
    await testDb.insert(schema.clipMockupComments).values({
      videoId: seed.untouched.id,
      clipMockupChapterId: mockupChapter.id,
      body: "Chapter note",
    });
    const v1 = await commit(seed.course.id, "v1");
    await testDb
      .update(schema.learningGoals)
      .set({ title: "Goal, reworded" })
      .where(eq(schema.learningGoals.id, goal.id));
    await testDb
      .update(schema.clips)
      .set({ text: "hello again" })
      .where(eq(schema.clips.videoId, seed.untouched.id));
    await commit(seed.course.id, "v2");
    const before = await everyRow();

    await run(revert({ courseId: seed.course.id }));

    expect(await contentOf(seed.draft.id)).toEqual(await contentOf(v1.id));
    const after = await everyRow();
    const kept = new Map(after.map((r) => [r.key, r.row]));
    expect(before.filter((r) => !kept.has(r.key)).map((r) => r.key)).toEqual(
      []
    );
    for (const comment of before.filter((r) =>
      r.key.startsWith("clipMockupComments ")
    )) {
      expect(kept.get(comment.key)).toEqual(comment.row);
    }
    const archivedNow = async () => ({
      goals: await testDb.query.learningGoals.findFirst({
        where: (g, { eq }) => eq(g.id, goal.id),
      }),
      beat: await testDb.query.beats.findFirst({
        where: (b, { eq }) => eq(b.id, beat),
      }),
      chapter: await testDb.query.chapters.findFirst({
        where: (c, { eq }) => eq(c.id, chapter),
      }),
      mockupChapter: await testDb.query.clipMockupChapters.findFirst({
        where: (c, { eq }) => eq(c.id, mockupChapter.id),
      }),
    });
    const now = await archivedNow();
    expect(now.goals?.archived).toBe(true);
    expect(now.beat?.archived).toBe(true);
    expect(now.chapter?.archived).toBe(true);
    expect(now.mockupChapter?.archived).toBe(true);
    const thumbnails = await testDb.query.thumbnails.findMany({
      where: (t, { eq }) => eq(t.videoId, seed.untouched.id),
    });
    expect(thumbnails.filter((t) => t.archivedAt === null)).toHaveLength(1);
    expect(thumbnails.filter((t) => t.archivedAt !== null)).toHaveLength(1);
  });

  it("puts a rewritten Video's Clip Mockups back in their Chapter", async () => {
    const seed = await seedCourse();
    const chapter = only(await chapterIdsOf(seed.untouched.id));
    await testDb
      .update(schema.clipMockups)
      .set({ chapterId: chapter })
      .where(eq(schema.clipMockups.videoId, seed.untouched.id));
    await commit(seed.course.id, "v1");
    await testDb
      .update(schema.clipMockups)
      .set({ line: "Hello" })
      .where(eq(schema.clipMockups.videoId, seed.untouched.id));
    await commit(seed.course.id, "v2");

    await run(revert({ courseId: seed.course.id }));

    const chapters = new Map(
      (
        await testDb.query.chapters.findMany({
          where: (c, { eq }) => eq(c.videoId, seed.untouched.id),
        })
      ).map((c) => [c.id, c])
    );
    const live = (
      await testDb.query.clipMockups.findMany({
        where: (m, { and, eq }) =>
          and(eq(m.videoId, seed.untouched.id), eq(m.archived, false)),
      })
    ).map((m) => {
      const holder = chapters.get(m.chapterId ?? "");
      return [m.line, holder?.name, holder?.archived];
    });
    expect(live).toEqual([["Hi", "Intro", false]]);
    const archived = await testDb.query.clipMockups.findMany({
      where: (m, { and, eq }) =>
        and(eq(m.videoId, seed.untouched.id), eq(m.archived, true)),
    });
    expect(archived.map((m) => [m.line, m.chapterId])).toEqual([
      ["Hello", chapter],
    ]);
  });
});
