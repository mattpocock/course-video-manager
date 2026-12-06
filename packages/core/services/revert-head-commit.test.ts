import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { and, eq } from "drizzle-orm";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { LessonSectionOperationsService } from "./db-lesson-section-operations.server.js";
import { ClipOperationsService } from "./db-clip-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { storedStateOf } from "./commit.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";

let testDb: TestDb;
type Services =
  | CommitOperationsService
  | LessonSectionOperationsService
  | ClipOperationsService;
let layer: Layer.Layer<Services>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  const drizzle = Layer.succeed(DrizzleService, DrizzleService.make(testDb));
  layer = Layer.mergeAll(
    CommitOperationsService.Default,
    LessonSectionOperationsService.Default,
    ClipOperationsService.Default
  ).pipe(Layer.provide(drizzle));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const run = <A, E>(eff: Effect.Effect<A, E, Services>) =>
  Effect.runPromise(eff.pipe(Effect.provide(layer)));

const runExit = <A, E>(eff: Effect.Effect<A, E, Services>) =>
  Effect.runPromiseExit(eff.pipe(Effect.provide(layer)));

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row");
  return row;
};

const commit = (courseId: string, name: string) =>
  run(
    Effect.flatMap(CommitOperationsService, (svc) =>
      svc.commitDraft({ courseId, name, description: "" })
    )
  ).then(({ commit }) => commit);

const revert = (input: {
  courseId: string;
  commitId?: string;
  name?: string;
  description?: string;
}) =>
  Effect.flatMap(CommitOperationsService, (svc) => svc.revertHeadCommit(input));

async function seedCourse() {
  const course = only(
    await testDb.insert(schema.courses).values({ name: "Course" }).returning()
  );
  const draft = only(
    await testDb
      .insert(schema.courseVersions)
      .values({ repoId: course.id, name: "" })
      .returning()
  );
  const section = only(
    await testDb
      .insert(schema.sections)
      .values({ repoVersionId: draft.id, title: "01-intro", order: 1 })
      .returning()
  );
  const [kept, doomed] = await testDb
    .insert(schema.lessons)
    .values([
      { sectionId: section.id, title: "01.01-welcome", order: 1 },
      { sectionId: section.id, title: "01.02-setup", order: 2 },
    ])
    .returning();
  if (!kept || !doomed) throw new Error("expected two lessons");
  const [untouched, edited] = await testDb
    .insert(schema.videos)
    .values([
      { lessonId: kept.id, title: "welcome", originalFootagePath: "/f" },
      { lessonId: doomed.id, title: "setup", originalFootagePath: "/f" },
    ])
    .returning();
  if (!untouched || !edited) throw new Error("expected two videos");
  const film = (
    videoId: string,
    text: string,
    transcriptWords: ReadonlyArray<{ start: number; end: number; text: string }>
  ) =>
    run(
      Effect.flatMap(ClipOperationsService, (svc) =>
        svc.createClip({
          videoId,
          videoFilename: "take.mp4",
          sourceStartTime: 0,
          sourceEndTime: 5,
          text,
          transcriptWords,
          beforeItemId: null,
        })
      )
    );
  await film(untouched.id, "hello there", [
    { start: 0, end: 1, text: "hello" },
    { start: 1, end: 2, text: "there" },
  ]);
  await film(edited.id, "first take", []);
  await testDb
    .insert(schema.chapters)
    .values({ videoId: untouched.id, name: "Intro", order: "a0" });
  const mockup = only(
    await testDb
      .insert(schema.clipMockups)
      .values({
        videoId: untouched.id,
        line: "Hi",
        imagePath: "a.png",
        order: "a0",
      })
      .returning()
  );
  await testDb
    .insert(schema.clipMockupComments)
    .values({ videoId: untouched.id, clipMockupId: mockup.id, body: "Note" });
  await testDb
    .insert(schema.thumbnails)
    .values({ videoId: untouched.id, layers: [] });
  await testDb.insert(schema.beats).values([
    { videoId: untouched.id, title: "Beat", order: "a0" },
    { videoId: edited.id, title: "Setup beat", order: "a0" },
  ]);
  return { course, draft, section, kept, doomed, untouched, edited };
}

type Seed = Awaited<ReturnType<typeof seedCourse>>;

async function contentOf(versionId: string) {
  const sections = await testDb.query.sections.findMany({
    where: (s, { and, eq, isNull }) =>
      and(eq(s.repoVersionId, versionId), isNull(s.archivedAt)),
    with: {
      learningGoals: { where: (g, { eq }) => eq(g.archived, false) },
      lessons: {
        where: (l, { eq }) => eq(l.archived, false),
        with: {
          videos: {
            where: (v, { eq }) => eq(v.archived, false),
            with: {
              clips: true,
              beats: {
                where: (b, { eq }) => eq(b.archived, false),
                with: { beatLearningGoals: { with: { learningGoal: true } } },
              },
            },
          },
        },
      },
    },
  });
  const byOrder = <T extends { order: number | string }>(rows: T[]) =>
    [...rows].sort((a, b) => String(a.order).localeCompare(String(b.order)));
  return byOrder(sections).map((s) => ({
    lineageId: s.lineageId,
    title: s.title,
    order: s.order,
    goals: byOrder(s.learningGoals).map((g) => g.title),
    lessons: byOrder(s.lessons).map((l) => ({
      lineageId: l.lineageId,
      title: l.title,
      order: l.order,
      videos: l.videos.map((v) => ({
        lineageId: v.lineageId,
        title: v.title,
        clips: byOrder(v.clips).map((c) => [c.text, c.archived]),
        beats: byOrder(v.beats).map((b) => ({
          title: b.title,
          goals: b.beatLearningGoals.map((link) => link.learningGoal.title),
        })),
      })),
    })),
  }));
}

const draftRow = async (draftId: string) => {
  const row = await testDb.query.courseVersions.findFirst({
    where: (v, { eq }) => eq(v.id, draftId),
  });
  if (!row) throw new Error("no Draft");
  return row;
};

const lessonRow = async (id: string) => {
  const row = await testDb.query.lessons.findFirst({
    where: (l, { eq }) => eq(l.id, id),
  });
  if (!row) throw new Error(`no Lesson ${id}`);
  return row;
};

const clipIdsOf = async (videoId: string) =>
  (
    await testDb.query.clips.findMany({
      where: (c, { eq }) => eq(c.videoId, videoId),
      columns: { id: true },
    })
  ).map((c) => c.id);

const beatIdsOf = async (videoId: string) =>
  (
    await testDb.query.beats.findMany({
      where: (b, { eq }) => eq(b.videoId, videoId),
      columns: { id: true },
    })
  ).map((b) => b.id);

const mockupIdsOf = async (videoId: string) =>
  (
    await testDb.query.clipMockups.findMany({
      where: (m, { eq }) => eq(m.videoId, videoId),
      columns: { id: true },
    })
  ).map((m) => m.id);

async function commitV1ThenChangeAndCommitV2(seed: Seed) {
  const v1 = await commit(seed.course.id, "v1");
  await testDb
    .update(schema.sections)
    .set({ title: "01-start", rev: 4 })
    .where(eq(schema.sections.id, seed.section.id));
  await testDb
    .update(schema.lessons)
    .set({ archived: true })
    .where(eq(schema.lessons.id, seed.doomed.id));
  const added = only(
    await testDb
      .insert(schema.lessons)
      .values({ sectionId: seed.section.id, title: "01.03-extra", order: 3 })
      .returning()
  );
  await testDb
    .update(schema.clips)
    .set({ text: "second take" })
    .where(eq(schema.clips.videoId, seed.edited.id));
  const v2 = await commit(seed.course.id, "v2");
  return { v1, v2, added };
}

describe("revertHeadCommit", () => {
  it("makes a new head Commit whose content equals the reverted Commit's parent", async () => {
    const seed = await seedCourse();
    const { v1, v2 } = await commitV1ThenChangeAndCommitV2(seed);

    const { commit: reverted } = await run(
      revert({ courseId: seed.course.id })
    );

    expect(reverted).toMatchObject({
      repoId: seed.course.id,
      name: 'Revert "v2"',
      commitState: storedStateOf("none"),
    });
    expect(reverted.description).toContain('"v2"');
    expect(reverted.description).toContain(v2.id);
    expect(await contentOf(reverted.id)).toEqual(await contentOf(v1.id));
    const branch = await run(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getMainBranch(seed.course.id)
      )
    );
    expect(branch.head?.id).toBe(reverted.id);
  });

  it("leaves the Draft matching the Revert, keeping its ids by Lineage", async () => {
    const seed = await seedCourse();
    const { added } = await commitV1ThenChangeAndCommitV2(seed);

    const { commit: reverted } = await run(
      revert({ courseId: seed.course.id })
    );

    expect(await contentOf(seed.draft.id)).toEqual(
      await contentOf(reverted.id)
    );
    expect((await lessonRow(seed.doomed.id)).archived).toBe(false);
    expect((await lessonRow(added.id)).archived).toBe(true);
    const section = await testDb.query.sections.findFirst({
      where: (s, { eq }) => eq(s.id, seed.section.id),
    });
    expect(section).toMatchObject({ title: "01-intro", archivedAt: null });
    expect(section?.rev).toBeGreaterThan(4);
    expect((await draftRow(seed.draft.id)).hasChanges).toBe(false);
  });

  it("keeps the Clip and Beat ids of a Video the reverted Commit did not change", async () => {
    const seed = await seedCourse();
    const clipsBefore = await clipIdsOf(seed.untouched.id);
    const beatsBefore = await beatIdsOf(seed.untouched.id);
    const mockupsBefore = await mockupIdsOf(seed.untouched.id);
    const editedClipsBefore = await clipIdsOf(seed.edited.id);
    await commitV1ThenChangeAndCommitV2(seed);

    await run(revert({ courseId: seed.course.id }));

    expect(await clipIdsOf(seed.untouched.id)).toEqual(clipsBefore);
    expect(await beatIdsOf(seed.untouched.id)).toEqual(beatsBefore);
    expect(await mockupIdsOf(seed.untouched.id)).toEqual(mockupsBefore);
    expect(await clipIdsOf(seed.edited.id)).not.toEqual(editedClipsBefore);
  });

  it("restores the reverted Commit's content when the Revert is itself reverted", async () => {
    const seed = await seedCourse();
    const { v2, added } = await commitV1ThenChangeAndCommitV2(seed);
    const { commit: first } = await run(revert({ courseId: seed.course.id }));

    const { commit: second } = await run(
      revert({ courseId: seed.course.id, commitId: first.id })
    );

    expect(second.name).toBe('Revert "Revert "v2""');
    expect(await contentOf(second.id)).toEqual(await contentOf(v2.id));
    expect(await contentOf(seed.draft.id)).toEqual(await contentOf(v2.id));
    expect((await lessonRow(added.id)).archived).toBe(false);
    expect((await lessonRow(seed.doomed.id)).archived).toBe(true);
  });

  it("removes a Learning Goal, and its Beat link, that the reverted Commit added", async () => {
    const seed = await seedCourse();
    const v1 = await commit(seed.course.id, "v1");
    const goal = only(
      await testDb
        .insert(schema.learningGoals)
        .values({ sectionId: seed.section.id, title: "Goal", order: 1 })
        .returning()
    );
    const beat = only(await beatIdsOf(seed.untouched.id));
    await testDb
      .insert(schema.beatLearningGoals)
      .values({ beatId: beat, learningGoalId: goal.id });
    await commit(seed.course.id, "v2");

    const { commit: reverted } = await run(
      revert({ courseId: seed.course.id })
    );

    expect(await contentOf(reverted.id)).toEqual(await contentOf(v1.id));
    expect(await contentOf(seed.draft.id)).toEqual(await contentOf(v1.id));
  });

  it("keeps a linked Video's Clip and Beat ids when only a Learning Goal's title went back", async () => {
    const seed = await seedCourse();
    const goal = only(
      await testDb
        .insert(schema.learningGoals)
        .values({ sectionId: seed.section.id, title: "Goal", order: 1 })
        .returning()
    );
    const beat = only(await beatIdsOf(seed.untouched.id));
    await testDb
      .insert(schema.beatLearningGoals)
      .values({ beatId: beat, learningGoalId: goal.id });
    const clipsBefore = await clipIdsOf(seed.untouched.id);
    const v1 = await commit(seed.course.id, "v1");
    await testDb
      .update(schema.learningGoals)
      .set({ title: "Goal, reworded" })
      .where(eq(schema.learningGoals.id, goal.id));
    await commit(seed.course.id, "v2");

    await run(revert({ courseId: seed.course.id }));

    expect(await contentOf(seed.draft.id)).toEqual(await contentOf(v1.id));
    expect(await clipIdsOf(seed.untouched.id)).toEqual(clipsBefore);
    expect(await beatIdsOf(seed.untouched.id)).toEqual([beat]);
  });

  it("swaps reordered Lessons and a moved Video back without a clash", async () => {
    const seed = await seedCourse();
    const v1 = await commit(seed.course.id, "v1");
    const setLesson = (id: string, order: number) =>
      testDb
        .update(schema.lessons)
        .set({ order })
        .where(eq(schema.lessons.id, id));
    await setLesson(seed.kept.id, 9);
    await setLesson(seed.doomed.id, 1);
    await setLesson(seed.kept.id, 2);
    await testDb
      .update(schema.videos)
      .set({ lessonId: seed.doomed.id })
      .where(eq(schema.videos.id, seed.untouched.id));
    await commit(seed.course.id, "v2");

    await run(revert({ courseId: seed.course.id }));

    expect(await contentOf(seed.draft.id)).toEqual(await contentOf(v1.id));
    expect((await lessonRow(seed.kept.id)).order).toBe(1);
    const video = await testDb.query.videos.findFirst({
      where: (v, { eq }) => eq(v.id, seed.untouched.id),
    });
    expect(video?.lessonId).toBe(seed.kept.id);
  });

  it("refuses a later save that carries a Rev from before the Revert", async () => {
    const seed = await seedCourse();
    await commitV1ThenChangeAndCommitV2(seed);

    await run(revert({ courseId: seed.course.id }));

    const exit = await runExit(
      Effect.flatMap(LessonSectionOperationsService, (svc) =>
        svc.updateSectionTitle(seed.section.id, "01-stale", 4)
      )
    );
    expect(exit).toMatchObject({
      _tag: "Failure",
      cause: { error: { _tag: "StaleWriteError" } },
    });
  });

  it("takes the name and description it is given", async () => {
    const seed = await seedCourse();
    await commitV1ThenChangeAndCommitV2(seed);

    const { commit: reverted } = await run(
      revert({
        courseId: seed.course.id,
        name: "undo extra",
        description: "Back to v1",
      })
    );

    expect(reverted).toMatchObject({
      name: "undo extra",
      description: "Back to v1",
    });
  });

  it("refuses a name another Commit wears", async () => {
    const seed = await seedCourse();
    await commitV1ThenChangeAndCommitV2(seed);

    const exit = await runExit(
      revert({ courseId: seed.course.id, name: "v1" })
    );

    expect(exit).toMatchObject({
      cause: { error: { _tag: "CommitNameTakenError", name: "v1" } },
    });
  });

  describe("refuses, writing nothing", () => {
    const expectRefused = async (
      seed: Seed,
      input: { commitId?: string },
      reason: string
    ) => {
      const before = await contentOf(seed.draft.id);
      const commitsBefore = await run(
        Effect.flatMap(CommitOperationsService, (svc) =>
          svc.getCommits(seed.course.id)
        )
      );

      const exit = await runExit(
        revert({ courseId: seed.course.id, ...input })
      );

      expect(exit).toMatchObject({
        _tag: "Failure",
        cause: { error: { _tag: "RevertRefusedError", reason } },
      });
      expect(await contentOf(seed.draft.id)).toEqual(before);
      const commitsAfter = await run(
        Effect.flatMap(CommitOperationsService, (svc) =>
          svc.getCommits(seed.course.id)
        )
      );
      expect(commitsAfter.map((c) => c.id)).toEqual(
        commitsBefore.map((c) => c.id)
      );
    };

    it("a Commit that is not the head", async () => {
      const seed = await seedCourse();
      const { v1 } = await commitV1ThenChangeAndCommitV2(seed);
      await expectRefused(seed, { commitId: v1.id }, "not-head");
    });

    it("the Draft named as the Commit", async () => {
      const seed = await seedCourse();
      await commitV1ThenChangeAndCommitV2(seed);
      await expectRefused(seed, { commitId: seed.draft.id }, "not-head");
    });

    it("the first Commit, which has no parent", async () => {
      const seed = await seedCourse();
      await commit(seed.course.id, "v1");
      await expectRefused(seed, {}, "first-commit");
    });

    it("a Course with no Commit", async () => {
      const seed = await seedCourse();
      await expectRefused(seed, {}, "no-commit");
    });

    it("a Draft with uncommitted changes, which it keeps", async () => {
      const seed = await seedCourse();
      await commitV1ThenChangeAndCommitV2(seed);
      await run(
        Effect.flatMap(LessonSectionOperationsService, (svc) =>
          svc.updateSectionTitle(seed.section.id, "01-unsaved", "unchecked")
        )
      );

      await expectRefused(seed, {}, "uncommitted-changes");

      const section = await testDb.query.sections.findFirst({
        where: (s, { eq }) => eq(s.id, seed.section.id),
      });
      expect(section?.title).toBe("01-unsaved");
      expect((await draftRow(seed.draft.id)).hasChanges).toBe(true);
    });

    it("while a Publish is in progress", async () => {
      const seed = await seedCourse();
      const { v2 } = await commitV1ThenChangeAndCommitV2(seed);
      await testDb
        .update(schema.courseVersions)
        .set({ commitState: storedStateOf("in_progress") })
        .where(
          and(
            eq(schema.courseVersions.id, v2.id),
            eq(schema.courseVersions.repoId, seed.course.id)
          )
        );
      await expectRefused(seed, {}, "publish-in-progress");
    });
  });
});
