import { describe, expect, it } from "vitest";
import {
  computeDrift,
  type CanvasFacts,
} from "@/packages/planning-diagram/drift";
import type { PlanningState } from "@/packages/planning-diagram/store";

const store: PlanningState = {
  sections: [{ id: "s1", title: "Basics" }],
  lessons: [
    { id: "lesson-s1", sectionId: "s1", title: "Reading types" },
    { id: "lesson-s1-b", sectionId: "s1", title: "Writing types" },
  ],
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

const lessonBox = (lessonId: string, seenTitle?: string) => ({
  shapeId: `shape:${lessonId}`,
  lessonId,
  seenTitle:
    seenTitle ??
    store.lessons.find((l) => l.id === lessonId)?.title ??
    lessonId,
});

const inSync: CanvasFacts = {
  boxes: [box("a"), box("b"), box("c")],
  lessonBoxes: [lessonBox("lesson-s1"), lessonBox("lesson-s1-b")],
  arrows: [{ arrowId: "shape:ab", prerequisiteId: "a", dependentId: "b" }],
};

const goalsOnly = (
  boxes: CanvasFacts["boxes"],
  arrows: CanvasFacts["arrows"] = []
): CanvasFacts => ({ boxes, lessonBoxes: inSync.lessonBoxes, arrows });

describe("computeDrift", () => {
  it("reports nothing when the canvas and the store agree", () => {
    expect(computeDrift(inSync, store)).toEqual({
      unplacedGoals: [],
      ghostDependencies: [],
      deletedGoalBoxes: [],
      invalidArrows: [],
      renamedBoxes: [],
      unplacedLessons: [],
      deletedLessonBoxes: [],
      renamedLessonBoxes: [],
    });
  });

  it("puts goals with no box in the tray, in the store's order", () => {
    const drift = computeDrift(goalsOnly([box("b")]), store);

    expect(drift.unplacedGoals.map((g) => g.id)).toEqual(["a", "c"]);
  });

  it("shows a store dependency between two placed boxes with no arrow as a ghost", () => {
    const drift = computeDrift({ ...inSync, arrows: [] }, store);

    expect(drift.ghostDependencies).toEqual([
      { prerequisiteId: "a", dependentId: "b" },
    ]);
  });

  it("shows no ghost while either end is still in the tray", () => {
    const drift = computeDrift(goalsOnly([box("a")]), store);

    expect(drift.ghostDependencies).toEqual([]);
  });

  it("marks a box whose goal was deleted, and its arrows, as invalid", () => {
    const drift = computeDrift(
      goalsOnly(
        [box("a"), box("b"), box("gone")],
        [
          { arrowId: "shape:ab", prerequisiteId: "a", dependentId: "b" },
          { arrowId: "shape:bx", prerequisiteId: "b", dependentId: "gone" },
        ]
      ),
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

  describe("Lesson boxes", () => {
    it("lists Lessons with no box, in the store's order", () => {
      const drift = computeDrift(
        { ...inSync, lessonBoxes: [lessonBox("lesson-s1-b")] },
        store
      );

      expect(drift.unplacedLessons).toEqual([
        { id: "lesson-s1", sectionId: "s1", title: "Reading types" },
      ]);
    });

    it("marks a box whose Lesson is gone (archived) as deleted", () => {
      const archived = {
        ...store,
        lessons: store.lessons.filter((l) => l.id !== "lesson-s1-b"),
      };

      expect(computeDrift(inSync, archived).deletedLessonBoxes).toEqual([
        { shapeId: "shape:lesson-s1-b", lessonId: "lesson-s1-b" },
      ]);
    });

    it("names a box whose Lesson was renamed elsewhere, so it can take the new title", () => {
      const renamed = {
        ...store,
        lessons: store.lessons.map((l) =>
          l.id === "lesson-s1" ? { ...l, title: "Reading generics" } : l
        ),
      };

      expect(computeDrift(inSync, renamed).renamedLessonBoxes).toEqual([
        {
          shapeId: "shape:lesson-s1",
          lessonId: "lesson-s1",
          title: "Reading generics",
          seenTitle: "Reading types",
        },
      ]);
    });
  });
});
