import { landOnMain, onFixtureBranch } from "../test-utils/fixture-branch.js";
import { and, eq, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import {
  generateTreeBelow,
  type Overrides,
} from "../test-utils/copy-round-trip.js";
import { ActingUser } from "./acting-user.js";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { createBranchOperations } from "./db-branch-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { diffTrees, type TreeChange } from "./tree-diff.js";
import { loadTreeSnapshot } from "./tree-snapshot.server.js";

let testDb: TestDb;
let layer: Layer.Layer<CommitOperationsService | ActingUser>;

const run = <A, E>(
  effect: Effect.Effect<A, E, CommitOperationsService | ActingUser>
) => Effect.runPromise(Effect.provide(effect, layer));

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  layer = Layer.merge(
    CommitOperationsService.Default.pipe(
      Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
    ),
    ActingUser.test
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const db = () => DrizzleService.make(testDb);

const present = <T>(row: T | undefined): T => {
  if (row === undefined) throw new Error("the fixture has no such row");
  return row;
};

const inserted = async <T>(rows: Promise<T[]>) => present((await rows)[0]);

const checkedValues = (ctx: {
  snapshotId: string;
  agentSessionId: string;
}): Overrides => ({
  "video.format": () => "short",
  "video.pitchId": () => null,
  "video.recorder": () => "cvm",
  "clip.transcriptionStatus": (i) => (i % 2 === 0 ? "failed" : "queued"),
  "clip.archived": (i) => i % 2 === 1,
  "clip.sceneOverride": () => "Code",
  "clip.origin": () => "cli",
  "clip.diagramSnapshotId": () => ctx.snapshotId,
  "clip_mockup.voiceStatus": () => "ready",
  "clip_mockup.voiceError": () => null,
  "posting_queue_entry.state": () => "posted",
  "clip_layer.kind": () => "footage",
  "clip_layer.sessionFile": () => "screen",
  "recording_session.status": () => "stopped",
  "recording_session.silenceLength": () => "long",
  "recording_session.format": () => "short",
  "recording_session_scene_event.scene": () => "Code",
  "recording_session.avCalibrationId": () => null,
  "active_time_span.activity": () => "editing",
  "active_time_span.courseId": () => null,
  "active_time_span.branchId": () => null,
  "active_time_span.userId": () => null,
  "agent_session_entry.agentSessionId": () => ctx.agentSessionId,
  "agent_session_entry.kind": () => "skillCall",
  "agent_session_entry.via": () => "slashCommand",
  "clip_mockup_comment.clipMockupId": (i) => (i % 2 === 0 ? undefined : null),
  "clip_mockup_comment.chapterId": (i) => (i % 2 === 1 ? undefined : null),
});

const generatedDraft = async () => {
  const course = await inserted(
    testDb.insert(schema.courses).values({ name: "Course" }).returning()
  );
  const version = await inserted(
    testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: "v1" })
      .returning()
  );
  const diagram = await inserted(
    testDb.insert(schema.diagrams).values({ name: "Diagram" }).returning()
  );
  const snapshot = await inserted(
    testDb
      .insert(schema.diagramSnapshots)
      .values({ diagramId: diagram.id, scene: {}, contentHash: "h" })
      .returning()
  );
  const agentSession = await inserted(
    testDb
      .insert(schema.agentSessions)
      .values({ sourceSessionId: "agent-session" })
      .returning()
  );
  await generateTreeBelow(
    testDb,
    schema.commits,
    version.id,
    checkedValues({ snapshotId: snapshot.id, agentSessionId: agentSession.id })
  );
  return { course, version };
};

const committedTree = async () => {
  const { course, version } = await generatedDraft();
  const { commit } = await run(
    Effect.flatMap(CommitOperationsService, (ops) =>
      onFixtureBranch(
        ops.commitDraft({ courseId: course.id, name: "v1", description: "" })
      )
    )
  );
  return { courseId: course.id, draftId: version.id, commitId: commit.id };
};

const diff = (beforeId: string, afterId: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const before = yield* loadTreeSnapshot(db(), beforeId);
      const after = yield* loadTreeSnapshot(db(), afterId);
      return diffTrees(before, after);
    })
  );

const firstLive = async <T extends { id: string }>(rows: Promise<T[]>) =>
  present((await rows)[0]);

const kinds = (changes: ReadonlyArray<TreeChange>) =>
  changes.map((c) =>
    "entity" in c
      ? `${c.entity} ${c.change}${c.change === "changed" ? ` ${c.fields.join(",")}` : ""}`
      : `${c.relation} ${c.change}`
  );

const lessonsOf = (versionId: string) =>
  testDb
    .select({ id: schema.lessons.id, title: schema.lessons.title })
    .from(schema.lessons)
    .innerJoin(
      schema.sections,
      eq(schema.lessons.sectionId, schema.sections.id)
    )
    .where(
      and(
        eq(schema.sections.commitId, versionId),
        eq(schema.lessons.archived, false)
      )
    );

const videosOf = (versionId: string) =>
  testDb
    .select({ id: schema.videos.id })
    .from(schema.videos)
    .innerJoin(schema.lessons, eq(schema.videos.lessonId, schema.lessons.id))
    .innerJoin(
      schema.sections,
      eq(schema.lessons.sectionId, schema.sections.id)
    )
    .where(
      and(
        eq(schema.sections.commitId, versionId),
        eq(schema.lessons.archived, false),
        eq(schema.videos.archived, false)
      )
    );

const liveClipOf = async (versionId: string) => {
  for (const video of await videosOf(versionId)) {
    const [clip] = await testDb
      .select({ id: schema.clips.id })
      .from(schema.clips)
      .where(
        and(
          eq(schema.clips.videoId, video.id),
          eq(schema.clips.archived, false)
        )
      );
    if (clip !== undefined) return clip;
  }
  throw new Error("the fixture has no live Clip");
};

describe("Tree Diff of a Draft and its Commit, from the database", () => {
  it("finds nothing between a Draft and the Commit just made of it, every column filled", async () => {
    const { draftId, commitId } = await committedTree();
    expect(await diff(commitId, draftId)).toEqual([]);
  });

  it("finds nothing between a new Branch's Draft and its head", async () => {
    const { courseId, commitId } = await committedTree();
    await landOnMain(testDb, courseId, commitId);
    const branch = await run(
      createBranchOperations(db()).createBranch(courseId, "work")
    );
    const [draft] = await testDb
      .select({ id: schema.commits.id })
      .from(schema.commits)
      .where(eq(schema.commits.branchId, branch.id));
    expect(await diff(commitId, present(draft).id)).toEqual([]);
  });

  it("counts an edit then its undo as zero, though the Rev moved", async () => {
    const { draftId, commitId } = await committedTree();
    const lesson = await firstLive(lessonsOf(draftId));
    const rename = (title: string) =>
      testDb
        .update(schema.lessons)
        .set({ title, rev: 99 })
        .where(eq(schema.lessons.id, lesson.id));

    await rename("Renamed");
    expect(kinds(await diff(commitId, draftId))).toEqual([
      "lesson changed title",
    ]);
    await rename(lesson.title);
    expect(await diff(commitId, draftId)).toEqual([]);
  });

  it("finds a field change on every kind, by its field name", async () => {
    const { draftId, commitId } = await committedTree();
    const video = await firstLive(videosOf(draftId));
    const clip = await liveClipOf(draftId);
    const where = <T extends { videoId: unknown }>(table: T) =>
      eq(table.videoId as never, video.id);
    await testDb
      .update(schema.sections)
      .set({ description: "x" })
      .where(eq(schema.sections.commitId, draftId));
    await testDb
      .update(schema.learningGoals)
      .set({ priority: 9 })
      .where(eq(schema.learningGoals.commitId, draftId));
    await testDb
      .update(schema.videos)
      .set({ body: "x" })
      .where(eq(schema.videos.id, video.id));
    await testDb
      .update(schema.clips)
      .set({ text: "x" })
      .where(eq(schema.clips.id, clip.id));
    await testDb
      .update(schema.chapters)
      .set({ name: "x" })
      .where(where(schema.chapters));
    await testDb
      .update(schema.clipMockups)
      .set({ line: "x" })
      .where(where(schema.clipMockups));
    await testDb
      .update(schema.thumbnails)
      .set({ filePath: "x" })
      .where(where(schema.thumbnails));

    const changed = new Set(kinds(await diff(commitId, draftId)));
    for (const expected of [
      "section changed description",
      "learningGoal changed priority",
      "video changed body",
      "clip changed text",
      "chapter changed name",
      "clipMockup changed line",
      "thumbnail changed filePath",
    ]) {
      expect(changed, expected).toContain(expected);
    }
  });

  it("compares rows without a Lineage as one field of their owner", async () => {
    const { draftId, commitId } = await committedTree();
    const clip = await liveClipOf(draftId);
    await testDb
      .delete(schema.clipLayers)
      .where(eq(schema.clipLayers.clipId, clip.id));
    await testDb
      .update(schema.clipTranscriptWords)
      .set({ text: "x" })
      .where(eq(schema.clipTranscriptWords.clipId, clip.id));
    expect(kinds(await diff(commitId, draftId))).toEqual([
      "clip changed layers,transcriptWords",
    ]);
  });

  it("finds a Lesson archived, a Lesson moved and a Learning Goal Dependency removed", async () => {
    const { draftId, commitId } = await committedTree();
    const lessons = await testDb
      .select({ id: schema.lessons.id, sectionId: schema.lessons.sectionId })
      .from(schema.lessons)
      .innerJoin(
        schema.sections,
        eq(schema.lessons.sectionId, schema.sections.id)
      )
      .where(eq(schema.sections.commitId, draftId));
    const sections = await testDb
      .select({ id: schema.sections.id })
      .from(schema.sections)
      .where(eq(schema.sections.commitId, draftId));
    const archived = present(lessons[0]);
    const moved = present(lessons[1]);
    await testDb
      .update(schema.lessons)
      .set({ archived: true })
      .where(eq(schema.lessons.id, archived.id));
    await testDb
      .update(schema.lessons)
      .set({
        sectionId: present(sections.find((s) => s.id !== moved.sectionId)).id,
        order: 1e6,
      })
      .where(eq(schema.lessons.id, moved.id));
    const before = await diff(commitId, draftId);
    await testDb.execute(
      sql`delete from ${schema.learningGoalDependencies} d using ${schema.learningGoals} g where g.id = d.dependent_id and g.commit_id = ${draftId}`
    );
    const after = await diff(commitId, draftId);

    expect(kinds(before)).toEqual([
      "lesson moved",
      "lesson archived",
      "chapterLearningGoal removed",
    ]);
    const added = kinds(after).filter((k) => !kinds(before).includes(k));
    expect(added.length).toBeGreaterThan(0);
    expect(new Set(added)).toEqual(new Set(["learningGoalDependency removed"]));
  });

  it("finds the same changes in the Draft as in the Commit then made of it", async () => {
    const { courseId, draftId, commitId } = await committedTree();
    const videos = await videosOf(draftId);
    const archived = present(videos[0]);
    const edited = present(videos[1]);
    await testDb
      .update(schema.videos)
      .set({ archived: true })
      .where(eq(schema.videos.id, archived.id));
    await testDb
      .update(schema.videos)
      .set({ title: "Edited" })
      .where(eq(schema.videos.id, edited.id));
    const draft = kinds(await diff(commitId, draftId));
    expect(draft).toEqual([
      "video changed title",
      "video archived",
      "chapterLearningGoal removed",
    ]);

    const { commit } = await run(
      Effect.flatMap(CommitOperationsService, (ops) =>
        onFixtureBranch(
          ops.commitDraft({ courseId, name: "v2", description: "" })
        )
      )
    );
    expect(kinds(await diff(commitId, commit.id))).toEqual(draft);
    expect(await diff(commit.id, draftId)).toEqual([]);
  });
});
