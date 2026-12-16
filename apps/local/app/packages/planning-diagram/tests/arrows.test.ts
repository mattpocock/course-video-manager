import { describe, expect, it } from "vitest";
import { deriveArrows } from "@/packages/planning-diagram/arrows";
import type { CanvasFacts } from "@/packages/planning-diagram/drift";
import type { PlanningState } from "@/packages/planning-diagram/store";

const goal = (id: string) => ({
  id,
  lessonId: null,
  sectionId: "s1",
  title: `Synthetic goal ${id}`,
  priority: 2,
});

const state: PlanningState = {
  sections: [{ id: "s1", title: "Synthetic Section" }],
  lessons: [],
  goals: [goal("a"), goal("b"), goal("c")],
  dependencies: [
    { prerequisiteId: "a", dependentId: "b" },
    { prerequisiteId: "b", dependentId: "c" },
  ],
};

const box = (goalId: string) => ({
  shapeId: `shape:${goalId}`,
  goalId,
  seenTitle: `Synthetic goal ${goalId}`,
});

const arrow = (prerequisiteId: string, dependentId: string) => ({
  arrowId: `shape:${prerequisiteId}${dependentId}`,
  prerequisiteId,
  dependentId,
});

const canvas = (
  goalIds: string[],
  arrows: CanvasFacts["arrows"] = []
): CanvasFacts => ({ boxes: goalIds.map(box), lessonBoxes: [], arrows });

describe("deriveArrows", () => {
  it("draws every dependency between two placed goals that no arrow draws", () => {
    expect(deriveArrows(canvas(["a", "b", "c"]), state)).toEqual({
      missing: state.dependencies,
      stale: [],
    });
  });

  it("draws nothing to a goal that is still in the tray", () => {
    expect(deriveArrows(canvas(["a", "b"]), state)).toEqual({
      missing: [{ prerequisiteId: "a", dependentId: "b" }],
      stale: [],
    });
  });

  it("has nothing to do when every dependency is drawn", () => {
    const drawn = canvas(["a", "b", "c"], [arrow("a", "b"), arrow("b", "c")]);

    expect(deriveArrows(drawn, state)).toEqual({ missing: [], stale: [] });
  });

  it("takes off an arrow between two live goals whose dependency is gone", () => {
    const drawn = canvas(["a", "b", "c"], [arrow("a", "b"), arrow("a", "c")]);

    expect(deriveArrows(drawn, state)).toEqual({
      missing: [{ prerequisiteId: "b", dependentId: "c" }],
      stale: ["shape:ac"],
    });
  });

  it("leaves an arrow to a deleted goal's box, so restoring the goal can bring its dependency back", () => {
    const drawn = canvas(
      ["a", "b", "gone"],
      [arrow("a", "b"), arrow("b", "gone")]
    );

    expect(deriveArrows(drawn, state)).toEqual({ missing: [], stale: [] });
  });
});
