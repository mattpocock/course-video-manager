import { describe, it, expect } from "vitest";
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
import { eq } from "drizzle-orm";

useRevertTestDb();

const NOTES_AND_DRAWINGS = {
  schema: { schemaVersion: 2, sequences: {} },
  store: {
    "shape:note": {
      typeName: "shape",
      id: "shape:note",
      type: "text",
      x: 10,
      y: 20,
      parentId: "page:page",
      props: {},
    },
  },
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

describe("revertHeadCommit and the Planning Diagram", () => {
  it("leaves the notes and drawings and their Rev alone when it restores goals: no box is repointed", async () => {
    const seed = await seedCourse();
    const goal = await addGoal(seed, "Goal", 1);
    await commit(seed.course.id, "v1");
    await testDb
      .update(schema.learningGoals)
      .set({ title: "Goal, reworded" })
      .where(eq(schema.learningGoals.id, goal.id));
    await commit(seed.course.id, "v2");
    await testDb.insert(schema.planningDiagrams).values({
      courseId: seed.course.id,
      rev: 3,
      document: NOTES_AND_DRAWINGS,
    });

    await run(revert({ courseId: seed.course.id }));

    const diagram = only(await testDb.select().from(schema.planningDiagrams));
    expect(diagram.document).toEqual(NOTES_AND_DRAWINGS);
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
