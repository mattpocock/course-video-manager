import { describe, expect, it } from "vitest";
import {
  computeDrift,
  type CanvasFacts,
} from "@/packages/planning-diagram/drift";
import type { PlanningState } from "@/packages/planning-diagram/store";

const store: PlanningState = {
  sections: [{ id: "s1", title: "Basics" }],
  goals: [
    {
      id: "a",
      lessonId: "lesson-s1",
      sectionId: "s1",
      title: "Read a type",
      priority: 2,
    },
    {
      id: "b",
      lessonId: "lesson-s1",
      sectionId: "s1",
      title: "Write a type",
      priority: 2,
    },
    {
      id: "c",
      lessonId: "lesson-s1",
      sectionId: "s1",
      title: "Infer a type",
      priority: 2,
    },
  ],
  dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
};

const box = (goalId: string, seenTitle?: string) => ({
  shapeId: `shape:${goalId}`,
  goalId,
  seenTitle:
    seenTitle ?? store.goals.find((g) => g.id === goalId)?.title ?? goalId,
});

const inSync: CanvasFacts = {
  boxes: [box("a"), box("b"), box("c")],
  arrows: [{ arrowId: "shape:ab", prerequisiteId: "a", dependentId: "b" }],
};

describe("computeDrift", () => {
  it("reports nothing when the canvas and the store agree", () => {
    expect(computeDrift(inSync, store)).toEqual({
      unplacedGoals: [],
      ghostDependencies: [],
      deletedGoalBoxes: [],
      invalidArrows: [],
      renamedBoxes: [],
    });
  });

  it("puts goals with no box in the tray, in the store's order", () => {
    const drift = computeDrift({ boxes: [box("b")], arrows: [] }, store);

    expect(drift.unplacedGoals.map((g) => g.id)).toEqual(["a", "c"]);
  });

  it("shows a store dependency between two placed boxes with no arrow as a ghost", () => {
    const drift = computeDrift({ ...inSync, arrows: [] }, store);

    expect(drift.ghostDependencies).toEqual([
      { prerequisiteId: "a", dependentId: "b" },
    ]);
  });

  it("shows no ghost while either end is still in the tray", () => {
    const drift = computeDrift({ boxes: [box("a")], arrows: [] }, store);

    expect(drift.ghostDependencies).toEqual([]);
  });

  it("marks a box whose goal was deleted, and its arrows, as invalid", () => {
    const drift = computeDrift(
      {
        boxes: [box("a"), box("b"), box("gone")],
        arrows: [
          { arrowId: "shape:ab", prerequisiteId: "a", dependentId: "b" },
          { arrowId: "shape:bx", prerequisiteId: "b", dependentId: "gone" },
        ],
      },
      store
    );

    expect(drift.deletedGoalBoxes).toEqual([
      { shapeId: "shape:gone", goalId: "gone" },
    ]);
    expect(drift.invalidArrows).toEqual([
      {
        arrowId: "shape:bx",
        reason: "goal-deleted",
        dependency: { prerequisiteId: "b", dependentId: "gone" },
      },
    ]);
  });

  it("marks an arrow whose dependency was deleted as invalid", () => {
    const drift = computeDrift(inSync, { ...store, dependencies: [] });

    expect(drift.invalidArrows).toEqual([
      {
        arrowId: "shape:ab",
        reason: "dependency-deleted",
        dependency: { prerequisiteId: "a", dependentId: "b" },
      },
    ]);
  });

  it("flags a box whose goal was renamed elsewhere until the new title is seen", () => {
    const renamed = {
      ...store,
      goals: store.goals.map((g) =>
        g.id === "c" ? { ...g, title: "Infer a generic" } : g
      ),
    };

    expect(computeDrift(inSync, renamed).renamedBoxes).toEqual([
      {
        shapeId: "shape:c",
        goalId: "c",
        title: "Infer a generic",
        seenTitle: "Infer a type",
      },
    ]);
    const seen = {
      ...inSync,
      boxes: [box("a"), box("b"), box("c", "Infer a generic")],
    };
    expect(computeDrift(seen, renamed).renamedBoxes).toEqual([]);
  });
});
