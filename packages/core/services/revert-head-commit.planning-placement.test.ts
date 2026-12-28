import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { Exit } from "effect";
import * as schema from "../db/schema.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { createPlanningPlacementOperations } from "./db-planning-placement-operations.server.js";
import type { Placement } from "../lib/planning-placements.js";
import {
  run,
  runExit,
  only,
  commit,
  revert,
  seedCourse,
  testDb,
  useRevertTestDb,
  type Seed,
} from "./revert-head-commit-test-harness.js";

useRevertTestDb();

const placements = () =>
  createPlanningPlacementOperations(DrizzleService.make(testDb));

const addGoal = async (seed: Seed, title: string, order: number) =>
  only(
    await testDb
      .insert(schema.learningGoals)
      .values({ commitId: seed.draft.id, lessonId: seed.kept.id, title, order })
      .returning()
  );

const liveDraftGoals = (seed: Seed) =>
  testDb.query.learningGoals.findMany({
    where: (g, { and, eq }) =>
      and(eq(g.commitId, seed.draft.id), eq(g.archived, false)),
  });

const at = (placement: Placement) =>
  placement.kind === "section" || placement.kind === "bend"
    ? placement
    : { x: placement.x, y: placement.y, w: placement.w, h: placement.h };

describe("Placements", () => {
  it("names a box by a row id or its Lineage, keeps its size when only moved, and gives a new box the default size", async () => {
    const seed = await seedCourse();
    const goal = await addGoal(seed, "First", 1);
    const ops = placements();

    const placed = await run(
      ops.setPlacement(seed.course.id, "goal", goal.id, { x: 10, y: 20 })
    );
    expect(placed).toMatchObject({
      kind: "goal",
      lineageId: goal.lineageId,
    });
    expect(at(placed)).toEqual({ x: 10, y: 20, w: 260, h: 112 });

    await run(
      ops.setPlacement(seed.course.id, "goal", goal.lineageId, {
        x: 1,
        y: 2,
        w: 300,
        h: 150,
      })
    );
    await run(
      ops.setPlacement(seed.course.id, "goal", goal.id, { x: 5, y: 6 })
    );
    expect(
      at(await run(ops.getPlacement(seed.course.id, "goal", goal.lineageId)))
    ).toEqual({ x: 5, y: 6, w: 300, h: 150 });

    await run(
      ops.setSectionColour(seed.course.id, seed.kept.sectionId, "teal")
    );
    const listed = await run(ops.listPlacements(seed.course.id));
    expect(listed.map((p) => [p.kind, p.lineageId])).toEqual([
      ["goal", goal.lineageId],
      ["section", expect.any(String)],
    ]);
    expect(listed[1]).toMatchObject({ colour: "teal" });

    await run(ops.removePlacement(seed.course.id, "goal", goal.id));
    const gone = await runExit(
      ops.getPlacement(seed.course.id, "goal", goal.id)
    );
    expect(Exit.isFailure(gone)).toBe(true);
  });

  it("keeps a goal arrow's bend keyed by its two goals' Lineages, and a straight arrow keeps none", async () => {
    const seed = await seedCourse();
    const a = await addGoal(seed, "First", 1);
    const b = await addGoal(seed, "Second", 2);
    const ops = placements();

    const bent = await run(
      ops.setArrowBend(seed.course.id, a.id, b.lineageId, {
        kind: "arc",
        bend: 120,
        elbowMidPoint: 0.5,
      })
    );
    expect(bent).toMatchObject({
      kind: "bend",
      lineageId: a.lineageId,
      dependentLineageId: b.lineageId,
      look: { kind: "arc", bend: 120, elbowMidPoint: 0.5 },
    });
    await run(
      ops.setArrowBend(seed.course.id, b.id, a.id, {
        kind: "elbow",
        bend: 0,
        elbowMidPoint: 0.25,
      })
    );
    const listed = await run(ops.listPlacements(seed.course.id));
    expect(
      listed.flatMap((p) =>
        p.kind === "bend" ? [[p.lineageId, p.dependentLineageId]] : []
      )
    ).toEqual(
      expect.arrayContaining([
        [a.lineageId, b.lineageId],
        [b.lineageId, a.lineageId],
      ])
    );

    await run(ops.setArrowBend(seed.course.id, a.id, b.id, null));
    const left = await run(ops.listPlacements(seed.course.id));
    expect(
      left.flatMap((p) =>
        p.kind === "bend" ? [[p.lineageId, p.dependentLineageId]] : []
      )
    ).toEqual([[b.lineageId, a.lineageId]]);
  });

  it("refuses a box that names no row of the Course", async () => {
    const seed = await seedCourse();
    const goal = await addGoal(seed, "First", 1);
    const [other] = await testDb
      .insert(schema.courses)
      .values({ name: "Other" })
      .returning();
    if (!other) throw new Error("no Course");

    const refused = await runExit(
      placements().setPlacement(other.id, "goal", goal.id, { x: 0, y: 0 })
    );
    expect(Exit.isFailure(refused)).toBe(true);
    expect(JSON.stringify(refused)).toContain("NotFoundError");
  });

  it("draws a goal restored by a Revert at its last Placement, with nothing repointed", async () => {
    const seed = await seedCourse();
    const first = await addGoal(seed, "First", 1);
    await commit(seed.course.id, "v1");
    await run(
      placements().setPlacement(seed.course.id, "goal", first.id, {
        x: 300,
        y: 40,
        w: 260,
        h: 140,
      })
    );
    await testDb
      .update(schema.learningGoals)
      .set({ title: "First, reworded" })
      .where(eq(schema.learningGoals.id, first.id));
    await commit(seed.course.id, "v2");

    await run(revert({ courseId: seed.course.id }));

    const restored = only(await liveDraftGoals(seed));
    expect(restored.id).not.toBe(first.id);
    expect(restored.title).toBe("First");
    expect(
      at(
        await run(
          placements().getPlacement(seed.course.id, "goal", restored.id)
        )
      )
    ).toEqual({ x: 300, y: 40, w: 260, h: 140 });
    expect(await testDb.select().from(schema.planningDiagrams)).toEqual([]);
  });
});
