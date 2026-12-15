import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { Schema } from "effect";
import * as schema from "../db/schema.js";
import {
  run,
  only,
  commit,
  revert,
  seedCourse,
  testDb,
  useRevertTestDb,
  type Seed,
} from "./revert-head-commit-test-harness.js";

useRevertTestDb();

const goalBox = (key: string, goalId: string) => ({
  [`shape:${key}`]: {
    typeName: "shape",
    id: `shape:${key}`,
    type: "cvm-learning-goal",
    x: 0,
    y: 0,
    rotation: 0,
    parentId: "page:page",
    props: {
      goalId,
      seenTitle: "",
      sectionId: "",
      priority: 2,
      w: 260,
      h: 112,
    },
  },
});

const lessonBox = (key: string, lessonId: string) => ({
  [`shape:${key}`]: {
    typeName: "shape",
    id: `shape:${key}`,
    type: "cvm-lesson",
    x: 0,
    y: 0,
    rotation: 0,
    parentId: "page:page",
    props: { lessonId, w: 500, h: 300 },
  },
});

const drawDiagram = (courseId: string, store: Record<string, unknown>) =>
  testDb.insert(schema.planningDiagrams).values({
    courseId,
    rev: 3,
    document: { schema: { schemaVersion: 2, sequences: {} }, store },
  });

const StoredDocument = Schema.Struct({
  store: Schema.Record({
    key: Schema.String,
    value: Schema.Struct({
      props: Schema.Record({ key: Schema.String, value: Schema.Unknown }),
    }),
  }),
});

const diagramOf = async (courseId: string) => {
  const row = only(
    await testDb
      .select()
      .from(schema.planningDiagrams)
      .where(eq(schema.planningDiagrams.courseId, courseId))
  );
  const { store } = Schema.decodeUnknownSync(StoredDocument)(row.document);
  const propOf = (key: string, prop: string) =>
    String(store[`shape:${key}`]?.props[prop]);
  return {
    rev: row.rev,
    goalOf: (key: string) => propOf(key, "goalId"),
    lessonOf: (key: string) => propOf(key, "lessonId"),
  };
};

const addGoal = async (seed: Seed, title: string, order: number) =>
  only(
    await testDb
      .insert(schema.learningGoals)
      .values({
        commitId: seed.draft.id,
        lessonId: seed.kept.id,
        title,
        order,
      })
      .returning()
  );

const liveGoal = async (goalId: string) => {
  const row = await testDb.query.learningGoals.findFirst({
    where: (g, { eq }) => eq(g.id, goalId),
  });
  return row && !row.archived && row.commitId !== null ? row : undefined;
};

describe("revertHeadCommit and the Planning Diagram", () => {
  it("moves each goal box onto the restored Learning Goal of its lineage", async () => {
    const seed = await seedCourse();
    const first = await addGoal(seed, "First", 1);
    const second = await addGoal(seed, "Second", 2);
    await commit(seed.course.id, "v1");
    await testDb
      .update(schema.learningGoals)
      .set({ title: "First, reworded" })
      .where(eq(schema.learningGoals.id, first.id));
    await commit(seed.course.id, "v2");
    await drawDiagram(seed.course.id, {
      ...goalBox("a", first.id),
      ...goalBox("b", second.id),
      ...lessonBox("l", seed.kept.id),
    });

    await run(revert({ courseId: seed.course.id }));

    const diagram = await diagramOf(seed.course.id);
    const a = await liveGoal(diagram.goalOf("a"));
    const b = await liveGoal(diagram.goalOf("b"));
    expect(a?.commitId).toBe(seed.draft.id);
    expect(a?.title).toBe("First");
    expect(b?.commitId).toBe(seed.draft.id);
    expect(b?.title).toBe("Second");
    expect(diagram.lessonOf("l")).toBe(seed.kept.id);
    expect(diagram.rev).toBe(4);
  });

  it("leaves the box of a goal the reverted Commit added on its archived goal", async () => {
    const seed = await seedCourse();
    const kept = await addGoal(seed, "Kept", 1);
    await commit(seed.course.id, "v1");
    const added = await addGoal(seed, "Added", 2);
    await commit(seed.course.id, "v2");
    await drawDiagram(seed.course.id, {
      ...goalBox("kept", kept.id),
      ...goalBox("added", added.id),
    });

    await run(revert({ courseId: seed.course.id }));

    const diagram = await diagramOf(seed.course.id);
    expect((await liveGoal(diagram.goalOf("kept")))?.title).toBe("Kept");
    expect(diagram.goalOf("added")).toBe(added.id);
    expect(await liveGoal(added.id)).toBeUndefined();
  });

  it("moves the boxes back again when the Revert is itself reverted", async () => {
    const seed = await seedCourse();
    const goal = await addGoal(seed, "Goal", 1);
    await commit(seed.course.id, "v1");
    await testDb
      .update(schema.learningGoals)
      .set({ title: "Goal, reworded" })
      .where(eq(schema.learningGoals.id, goal.id));
    await commit(seed.course.id, "v2");
    await drawDiagram(seed.course.id, goalBox("a", goal.id));

    await run(revert({ courseId: seed.course.id }));
    await run(revert({ courseId: seed.course.id }));

    const diagram = await diagramOf(seed.course.id);
    expect((await liveGoal(diagram.goalOf("a")))?.title).toBe("Goal, reworded");
    expect(diagram.rev).toBe(5);
  });

  it("leaves the diagram and its Rev alone when the goals did not change", async () => {
    const seed = await seedCourse();
    const goal = await addGoal(seed, "Goal", 1);
    await commit(seed.course.id, "v1");
    await testDb
      .update(schema.lessons)
      .set({ title: "01.01-hello" })
      .where(eq(schema.lessons.id, seed.kept.id));
    await commit(seed.course.id, "v2");
    await drawDiagram(seed.course.id, goalBox("a", goal.id));

    await run(revert({ courseId: seed.course.id }));

    const diagram = await diagramOf(seed.course.id);
    expect(diagram.goalOf("a")).toBe(goal.id);
    expect(diagram.rev).toBe(3);
  });

  it("reverts a Course with no Planning Diagram", async () => {
    const seed = await seedCourse();
    const goal = await addGoal(seed, "Goal", 1);
    await commit(seed.course.id, "v1");
    await testDb
      .update(schema.learningGoals)
      .set({ title: "Goal, reworded" })
      .where(eq(schema.learningGoals.id, goal.id));
    await commit(seed.course.id, "v2");

    await run(revert({ courseId: seed.course.id }));

    expect(await testDb.select().from(schema.planningDiagrams)).toHaveLength(0);
  });
});
