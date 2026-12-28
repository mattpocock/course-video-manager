import { beforeAll, beforeEach } from "vitest";
import { landOnMain, onFixtureBranch } from "../test-utils/fixture-branch.js";
import { Effect, Layer } from "effect";
import { and, eq } from "drizzle-orm";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { LessonSectionOperationsService } from "./db-lesson-section-operations.server.js";
import { ClipOperationsService } from "./db-clip-operations.server.js";
import { BranchOperationsService } from "./db-branch-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";
import { ActingUser } from "./acting-user.js";

export let testDb: TestDb;
type Services =
  | CommitOperationsService
  | LessonSectionOperationsService
  | ClipOperationsService
  | BranchOperationsService
  | ActingUser;
let layer: Layer.Layer<Services>;

export const useRevertTestDb = () => {
  beforeAll(async () => {
    testDb = (await createTestDb()).testDb;
    const drizzle = Layer.succeed(DrizzleService, DrizzleService.make(testDb));
    layer = Layer.mergeAll(
      ActingUser.test,
      CommitOperationsService.Default,
      LessonSectionOperationsService.Default,
      ClipOperationsService.Default,
      BranchOperationsService.Default
    ).pipe(Layer.provide(drizzle));
  });

  beforeEach(async () => {
    await truncateAllTables(testDb);
  });
};

export const run = <A, E>(eff: Effect.Effect<A, E, Services>) =>
  Effect.runPromise(eff.pipe(Effect.provide(layer)));

export const runExit = <A, E>(eff: Effect.Effect<A, E, Services>) =>
  Effect.runPromiseExit(eff.pipe(Effect.provide(layer)));

export const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row");
  return row;
};

export const commit = async (courseId: string, name: string) => {
  const { commit: made } = await run(
    onFixtureBranch(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.commitDraft({ courseId, name, description: "" })
      )
    )
  );
  await landOnMain(testDb, courseId, made.id);
  return made;
};

export const revert = (commitId: string) =>
  Effect.flatMap(CommitOperationsService, (svc) => svc.revertCommit(commitId));

export const draftOfBranch = async (courseId: string, name: string) => {
  const branch = await testDb.query.branches.findFirst({
    where: (b, { and, eq }) =>
      and(eq(b.courseId, courseId), eq(b.name, name), eq(b.state, "open")),
  });
  if (!branch) throw new Error(`no open Branch ${name}`);
  const draft = await testDb.query.commits.findFirst({
    where: (c, { and, eq }) =>
      and(eq(c.branchId, branch.id), eq(c.commitState, "draft")),
  });
  if (!draft) throw new Error(`Branch ${name} has no Draft`);
  return draft.id;
};

export const revertedDraft = async (commitId: string) => {
  const result = await run(revert(commitId));
  const course = await testDb.query.commits.findFirst({
    where: (c, { eq }) => eq(c.id, commitId),
  });
  if (!course) throw new Error("no reverted Commit");
  return {
    ...result,
    draftId: await draftOfBranch(course.repoId, result.branch),
  };
};

export async function seedCourse() {
  const course = only(
    await testDb.insert(schema.courses).values({ name: "Course" }).returning()
  );
  const draft = only(
    await testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: "" })
      .returning()
  );
  const section = only(
    await testDb
      .insert(schema.sections)
      .values({ commitId: draft.id, title: "01-intro", order: 1 })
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
  await testDb
    .insert(schema.chapters)
    .values({ videoId: edited.id, name: "Setup", order: "a0" });
  return { course, draft, section, kept, doomed, untouched, edited };
}

export type Seed = Awaited<ReturnType<typeof seedCourse>>;

export async function contentOf(versionId: string) {
  const sections = await testDb.query.sections.findMany({
    where: (s, { and, eq, isNull }) =>
      and(eq(s.commitId, versionId), isNull(s.archivedAt)),
    with: {
      lessons: {
        where: (l, { eq }) => eq(l.archived, false),
        with: {
          videos: {
            where: (v, { eq }) => eq(v.archived, false),
            with: {
              clips: { where: (c, { eq }) => eq(c.archived, false) },
              chapters: {
                where: (c, { eq }) => eq(c.archived, false),
                with: {
                  chapterLearningGoals: { with: { learningGoal: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  const goals = await testDb.query.learningGoals.findMany({
    where: (g, { and, eq }) =>
      and(eq(g.commitId, versionId), eq(g.archived, false)),
    with: { lesson: true },
  });
  const byOrder = <T extends { order: number | string }>(rows: T[]) =>
    [...rows].sort((a, b) => String(a.order).localeCompare(String(b.order)));
  const sectionContent = byOrder(sections).map((s) => ({
    lineageId: s.lineageId,
    title: s.title,
    order: s.order,
    lessons: byOrder(s.lessons).map((l) => ({
      lineageId: l.lineageId,
      title: l.title,
      order: l.order,
      videos: l.videos.map((v) => ({
        lineageId: v.lineageId,
        title: v.title,
        clips: byOrder(v.clips).map((c) => c.text),
        chapters: byOrder(v.chapters).map((c) => ({
          name: c.name,
          goals: c.chapterLearningGoals.map((link) => link.learningGoal.title),
        })),
      })),
    })),
  }));
  return {
    goals: byOrder(goals).map((g) => [g.title, g.lesson?.lineageId ?? null]),
    sections: sectionContent,
  };
}

export const draftRow = async (draftId: string) => {
  const row = await testDb.query.commits.findFirst({
    where: (v, { eq }) => eq(v.id, draftId),
  });
  if (!row) throw new Error("no Draft");
  return row;
};

export const lessonRow = async (id: string) => {
  const row = await testDb.query.lessons.findFirst({
    where: (l, { eq }) => eq(l.id, id),
  });
  if (!row) throw new Error(`no Lesson ${id}`);
  return row;
};

export const clipIdsOf = async (videoId: string) =>
  (
    await testDb.query.clips.findMany({
      where: (c, { eq }) => eq(c.videoId, videoId),
      columns: { id: true },
    })
  ).map((c) => c.id);

export const chapterIdsOf = async (videoId: string) =>
  (
    await testDb.query.chapters.findMany({
      where: (c, { eq }) => eq(c.videoId, videoId),
      columns: { id: true },
    })
  ).map((c) => c.id);

export const mockupIdsOf = async (videoId: string) =>
  (
    await testDb.query.clipMockups.findMany({
      where: (m, { eq }) => eq(m.videoId, videoId),
      columns: { id: true },
    })
  ).map((m) => m.id);

export async function commitV1ThenChangeAndCommitV2(seed: Seed) {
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

export const videoIn = async (versionId: string, lineageId: string) => {
  const rows = await testDb
    .select({ id: schema.videos.id })
    .from(schema.videos)
    .innerJoin(schema.lessons, eq(schema.lessons.id, schema.videos.lessonId))
    .innerJoin(
      schema.sections,
      eq(schema.sections.id, schema.lessons.sectionId)
    )
    .where(
      and(
        eq(schema.sections.commitId, versionId),
        eq(schema.videos.lineageId, lineageId)
      )
    );
  return only(rows).id;
};
