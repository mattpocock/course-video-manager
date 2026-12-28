import { FIXTURE_BRANCH, landOnMain } from "../test-utils/fixture-branch.js";
import { and, eq } from "drizzle-orm";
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
import { updateBranchFromMain } from "./branch-update.server.js";
import { createBranchOperations } from "./db-branch-operations.server.js";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { TargetBranch } from "./target-branch.js";
import {
  diffTrees,
  liveByKey,
  type TreeEntity,
  type TreeEntityKind,
  type TreeSnapshot,
} from "./tree-diff.js";
import { loadTreeSnapshot } from "./tree-snapshot.server.js";

let testDb: TestDb;
let layer: Layer.Layer<CommitOperationsService | ActingUser>;

const db = () => DrizzleService.make(testDb);

const run = <A, E>(
  effect: Effect.Effect<A, E, CommitOperationsService | ActingUser>,
  branch?: string
) =>
  Effect.runPromise(
    Effect.provide(
      branch === undefined
        ? effect
        : Effect.provideService(
            effect,
            TargetBranch,
            TargetBranch.named(branch)
          ),
      layer
    )
  );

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

const present = <T>(row: T | undefined): T => {
  if (row === undefined) throw new Error("the fixture has no such row");
  return row;
};

const inserted = async <T>(rows: Promise<T[]>) => present((await rows)[0]);

const overrides = (ctx: {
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

const generateInto = async (versionId: string) => {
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
      .values({ sourceSessionId: `agent-session-${versionId}` })
      .returning()
  );
  await generateTreeBelow(
    testDb,
    schema.commits,
    versionId,
    overrides({ snapshotId: snapshot.id, agentSessionId: agentSession.id })
  );
};

const newCourse = async () => {
  const course = await inserted(
    testDb.insert(schema.courses).values({ name: "Course" }).returning()
  );
  const draft = await inserted(
    testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: "" })
      .returning()
  );
  return { courseId: course.id, fixtureDraftId: draft.id };
};

const commit = async (courseId: string, name: string, branch?: string) => {
  const made = await run(
    Effect.flatMap(CommitOperationsService, (ops) =>
      ops.commitDraft({ courseId, name, description: "" })
    ),
    branch ?? FIXTURE_BRANCH
  );
  if (branch === undefined) await landOnMain(testDb, courseId, made.commit.id);
  return made.commit.id;
};

const branchDraft = async (courseId: string, name: string) => {
  const branch = await run(
    createBranchOperations(db()).createBranch(courseId, name)
  );
  const draft = await inserted(
    testDb
      .select({ id: schema.commits.id })
      .from(schema.commits)
      .where(
        and(
          eq(schema.commits.branchId, branch.id),
          eq(schema.commits.commitState, "draft")
        )
      )
  );
  return draft.id;
};

const update = async (courseId: string, branch: string) => {
  const result = await run(updateBranchFromMain(db(), courseId), branch);
  expect(result.conflicts).toEqual([]);
  if (result.commit === null) throw new Error("no Merge Commit");
  return { ...result, commit: result.commit };
};

const snapshot = (versionId: string) =>
  Effect.runPromise(loadTreeSnapshot(db(), versionId));

const live = (tree: TreeSnapshot, kind: TreeEntityKind) =>
  [...liveByKey(tree).values()]
    .filter((e) => e.kind === kind)
    .sort((a, b) => (a.lineageId < b.lineageId ? -1 : 1));

const same = (tree: TreeSnapshot, entity: TreeEntity) =>
  present(
    tree.entities.find(
      (e) => e.kind === entity.kind && e.lineageId === entity.lineageId
    )
  );

const field = (tree: TreeSnapshot, entity: TreeEntity, name: string) => {
  const value = same(tree, entity).fields[name];
  if (value === undefined) return undefined;
  const parsed: unknown = JSON.parse(value);
  return parsed;
};

const parents = (commitId: string) =>
  testDb
    .select({ parentId: schema.commitParents.parentId })
    .from(schema.commitParents)
    .where(eq(schema.commitParents.commitId, commitId))
    .orderBy(schema.commitParents.position)
    .then((rows) => rows.map((r) => r.parentId));

describe("Update from main, against the database", () => {
  it("brings a whole tree main added into the Branch, with every row below it", async () => {
    const { courseId, fixtureDraftId } = await newCourse();
    const v1 = await commit(courseId, "v1");
    const workDraftId = await branchDraft(courseId, "work");
    await generateInto(fixtureDraftId);
    const v2 = await commit(courseId, "v2");

    const added = await snapshot(v2);
    expect(new Set(added.entities.map((e) => e.kind)).size).toBe(8);
    expect(added.relations.length).toBeGreaterThan(0);

    const result = await update(courseId, "work");

    expect(result.commit.parents).toEqual([v1, v2]);
    expect(await parents(result.commit.id)).toEqual([v1, v2]);
    expect(result.mergeBase).toBe(v2);
    expect(diffTrees(await snapshot(v2), await snapshot(workDraftId))).toEqual(
      []
    );
    expect(
      diffTrees(await snapshot(v2), await snapshot(result.commit.id))
    ).toEqual([]);
  });

  it("merges each side's changes to the same tree", async () => {
    const { courseId, fixtureDraftId } = await newCourse();
    await generateInto(fixtureDraftId);
    const start = await snapshot(fixtureDraftId);
    const [video0, video1] = live(start, "video");
    const [lesson0, lesson1] = live(start, "lesson");
    const sections = live(start, "section");
    const goals = live(start, "learningGoal");
    const clip = live(start, "clip").find(
      (c) => c.parent !== video1?.lineageId && c.fields.layers !== "[]"
    );
    if (!video0 || !video1 || !lesson0 || !lesson1 || !clip || !goals[0]) {
      throw new Error("the generated tree is smaller than this test needs");
    }
    const elsewhere = present(
      sections.find((s) => s.lineageId !== lesson1.parent)
    );
    await testDb
      .update(schema.videos)
      .set({ script: "a\n\nb\n\nc" })
      .where(eq(schema.videos.id, video0.id));
    await commit(courseId, "v1");
    const workDraftId = await branchDraft(courseId, "work");
    const work = await snapshot(workDraftId);

    await testDb
      .update(schema.lessons)
      .set({ title: "Ours" })
      .where(eq(schema.lessons.id, same(work, lesson0).id));
    await testDb
      .update(schema.videos)
      .set({ script: "A\n\nb\n\nc" })
      .where(eq(schema.videos.id, same(work, video0).id));
    const oursHead = await commit(courseId, "ours", "work");

    await testDb
      .update(schema.lessons)
      .set({ description: "Theirs" })
      .where(eq(schema.lessons.id, lesson0.id));
    await testDb
      .update(schema.videos)
      .set({ script: "a\n\nb\n\nC" })
      .where(eq(schema.videos.id, video0.id));
    await testDb
      .update(schema.videos)
      .set({ archived: true })
      .where(eq(schema.videos.id, video1.id));
    await testDb
      .delete(schema.clipLayers)
      .where(eq(schema.clipLayers.clipId, clip.id));
    await testDb
      .update(schema.lessons)
      .set({ sectionId: same(start, elsewhere).id, order: 9000.5 })
      .where(eq(schema.lessons.id, lesson1.id));
    await testDb
      .delete(schema.learningGoalDependencies)
      .where(eq(schema.learningGoalDependencies.dependentId, goals[0].id));
    const mainHead = await commit(courseId, "v2");

    const result = await update(courseId, "work");
    expect(result.commit.parents).toEqual([oursHead, mainHead]);

    const merged = await snapshot(workDraftId);
    expect(field(merged, lesson0, "title")).toBe("Ours");
    expect(field(merged, lesson0, "description")).toBe("Theirs");
    expect(field(merged, video0, "script")).toBe("A\n\nb\n\nC");
    expect(liveByKey(merged).has(`video:${video1.lineageId}`)).toBe(false);
    expect(field(merged, clip, "layers")).toEqual([]);
    expect(same(merged, lesson1).parent).toBe(elsewhere.lineageId);
    expect(
      merged.relations.filter(
        (r) =>
          r.kind === "learningGoalDependency" && r.from === goals[0]?.lineageId
      )
    ).toEqual([]);
    expect(same(merged, lesson0).id).toBe(same(work, lesson0).id);
    expect(diffTrees(await snapshot(result.commit.id), merged)).toEqual([]);
  });

  it("records an Edit on the Branch for each entity the Merge changed", async () => {
    const { courseId, fixtureDraftId } = await newCourse();
    await generateInto(fixtureDraftId);
    await commit(courseId, "v1");
    await branchDraft(courseId, "work");
    const [lesson] = live(await snapshot(fixtureDraftId), "lesson");
    await testDb
      .update(schema.lessons)
      .set({ title: "Theirs" })
      .where(eq(schema.lessons.id, present(lesson).id));
    await commit(courseId, "v2");
    const before = await testDb.select().from(schema.edits);

    await update(courseId, "work");

    const added = (await testDb.select().from(schema.edits)).slice(
      before.length
    );
    expect(
      added.map((e) => [e.entityKind, e.action, e.branch, e.entityLineage])
    ).toEqual(
      expect.arrayContaining([
        ["lesson", "update", "work", present(lesson).lineageId],
        ["commit", "commit", "work", expect.any(String)],
      ])
    );
  });
});
