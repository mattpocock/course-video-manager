import { describe, it, expect } from "vitest";
import { Effect } from "effect";
import { eq } from "drizzle-orm";
import { ClipOperationsService } from "./db-clip-operations.server.js";
import * as schema from "../db/schema.js";
import { mergeTimeline } from "../lib/timeline.js";
import {
  run,
  only,
  commit,
  revertedDraft,
  seedCourse,
  contentOf,
  chapterIdsOf,
  testDb,
  useRevertTestDb,
  videoIn,
} from "./commit-revert-test-harness.js";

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
    clipMockups: schema.clipMockups,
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
  for (const row of await testDb.select().from(schema.chapterLearningGoals)) {
    rows.push({
      key: `chapterLearningGoals ${row.chapterId}>${row.learningGoalId}`,
      row,
    });
  }
  return rows;
};

describe("revertCommit keeps what it replaces", () => {
  it("brings back a Clip the reverted Commit archived, and keeps a Clip archived before it, still archived, without a duplicate", async () => {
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
    const v2 = await commit(seed.course.id, "v2");

    const { draftId } = await revertedDraft(v2.id);

    expect(await contentOf(draftId)).toEqual(await contentOf(v1.id));
    const video = await videoIn(draftId, seed.untouched.lineageId);
    const clipsNow = await testDb.query.clips.findMany({
      where: (c, { eq }) => eq(c.videoId, video),
    });
    expect(
      clipsNow.filter((c) => c.text === "an old take").map((c) => c.archived)
    ).toEqual([true]);
    expect(clipsNow.filter((c) => !c.archived).map((c) => c.text)).toEqual([
      "hello there",
    ]);
  });

  it("archives what the reverted Commit added, and hard-deletes nothing", async () => {
    const seed = await seedCourse();
    const v1 = await commit(seed.course.id, "v1");
    const goal = only(
      await testDb
        .insert(schema.learningGoals)
        .values({
          commitId: seed.draft.id,
          lessonId: seed.kept.id,
          title: "Goal",
          order: 1,
        })
        .returning()
    );
    const added = only(
      await testDb
        .insert(schema.lessons)
        .values({ sectionId: seed.section.id, title: "01.03-extra", order: 3 })
        .returning()
    );
    await run(
      Effect.flatMap(ClipOperationsService, (svc) =>
        svc.createClip({
          videoId: seed.untouched.id,
          videoFilename: "take.mp4",
          sourceStartTime: 5,
          sourceEndTime: 9,
          text: "a new take",
          transcriptWords: [],
          beforeItemId: null,
        })
      )
    );
    const v2 = await commit(seed.course.id, "v2");
    const before = await everyRow();

    const { draftId } = await revertedDraft(v2.id);

    expect(await contentOf(draftId)).toEqual(await contentOf(v1.id));
    const after = new Map((await everyRow()).map((r) => [r.key, r.row]));
    expect(before.filter((r) => after.get(r.key) === undefined)).toEqual([]);
    for (const row of before) expect(after.get(row.key)).toEqual(row.row);
    const onBranch = {
      goal: await testDb.query.learningGoals.findFirst({
        where: (g, { and, eq }) =>
          and(eq(g.commitId, draftId), eq(g.lineageId, goal.lineageId)),
      }),
      lesson: await testDb
        .select({ archived: schema.lessons.archived })
        .from(schema.lessons)
        .innerJoin(
          schema.sections,
          eq(schema.sections.id, schema.lessons.sectionId)
        )
        .where(eq(schema.sections.commitId, draftId))
        .then((rows) => rows),
      clip: await testDb.query.clips.findMany({
        where: (c, { eq }) => eq(c.text, "a new take"),
      }),
    };
    expect(onBranch.goal?.archived).toBe(true);
    expect(onBranch.lesson.filter((l) => l.archived)).toHaveLength(1);
    expect(added.archived).toBe(false);
    const branchVideo = await videoIn(draftId, seed.untouched.lineageId);
    expect(
      onBranch.clip
        .filter((c) => c.videoId === branchVideo)
        .map((c) => c.archived)
    ).toEqual([true]);
  });

  it("keeps the Clip Mockup comments and the Chapter's goal links on the revert Branch", async () => {
    const seed = await seedCourse();
    const goal = only(
      await testDb
        .insert(schema.learningGoals)
        .values({
          commitId: seed.draft.id,
          lessonId: seed.kept.id,
          title: "Goal",
          order: 1,
        })
        .returning()
    );
    const chapter = only(await chapterIdsOf(seed.untouched.id));
    await testDb
      .insert(schema.chapterLearningGoals)
      .values({ chapterId: chapter, learningGoalId: goal.id });
    await testDb.insert(schema.clipMockupComments).values({
      videoId: seed.untouched.id,
      chapterId: chapter,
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
    const v2 = await commit(seed.course.id, "v2");

    const { draftId } = await revertedDraft(v2.id);

    expect(await contentOf(draftId)).toEqual(await contentOf(v1.id));
    const video = await videoIn(draftId, seed.untouched.lineageId);
    const comments = await testDb.query.clipMockupComments.findMany({
      where: (c, { eq }) => eq(c.videoId, video),
    });
    expect(comments.map((c) => c.body).sort()).toEqual([
      "Chapter note",
      "Note",
    ]);
  });

  it("puts a Video's Clip Mockups back in their Chapter", async () => {
    const seed = await seedCourse();
    await commit(seed.course.id, "v1");
    await testDb
      .update(schema.clipMockups)
      .set({ line: "Hello" })
      .where(eq(schema.clipMockups.videoId, seed.untouched.id));
    const v2 = await commit(seed.course.id, "v2");

    const { draftId } = await revertedDraft(v2.id);

    const video = await videoIn(draftId, seed.untouched.lineageId);
    const activeChapters = await testDb.query.chapters.findMany({
      where: (c, { and, eq }) =>
        and(eq(c.videoId, video), eq(c.archived, false)),
    });
    const liveMockups = await testDb.query.clipMockups.findMany({
      where: (m, { and, eq }) =>
        and(eq(m.videoId, video), eq(m.archived, false)),
    });
    let above: string | undefined;
    const live = mergeTimeline({
      clips: [],
      chapters: activeChapters,
      clipMockups: liveMockups,
    }).flatMap((item) => {
      if (item.type === "chapter") {
        above = item.data.name;
        return [];
      }
      return [[item.data.line, above]];
    });
    expect(live).toEqual([["Hi", "Intro"]]);
  });

  it("brings back the layers of a Thumbnail the reverted Commit redrew", async () => {
    const seed = await seedCourse();
    await commit(seed.course.id, "v1");
    await testDb
      .update(schema.thumbnails)
      .set({ layers: [{ kind: "redrawn" }] })
      .where(eq(schema.thumbnails.videoId, seed.untouched.id));
    const v2 = await commit(seed.course.id, "v2");

    const { draftId } = await revertedDraft(v2.id);

    const video = await videoIn(draftId, seed.untouched.lineageId);
    const thumbnail = only(
      await testDb.query.thumbnails.findMany({
        where: (t, { eq }) => eq(t.videoId, video),
      })
    );
    expect(thumbnail.layers).toEqual([]);
  });
});
