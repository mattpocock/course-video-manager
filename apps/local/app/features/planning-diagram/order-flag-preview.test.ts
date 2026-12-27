import { describe, expect, it } from "vitest";
import type { PlanningState } from "@/packages/planning-diagram/store";
import {
  orderFlagChange,
  orderFlagDelta,
  previewOrderFlags,
} from "./order-flag-preview";

const goal = (id: string, lessonId: string, sectionId: string) => ({
  id,
  lessonId,
  sectionId,
  title: id,
  priority: 2,
});

const current: PlanningState = {
  sections: [
    { id: "s1", title: "One" },
    { id: "s2", title: "Two" },
  ],
  lessons: [
    { id: "l1", sectionId: "s1", title: "L1" },
    { id: "l2", sectionId: "s1", title: "L2" },
    { id: "l3", sectionId: "s2", title: "L3" },
  ],
  goals: [goal("a", "l1", "s1"), goal("b", "l2", "s1"), goal("c", "l3", "s2")],
  dependencies: [
    { prerequisiteId: "a", dependentId: "b" },
    { prerequisiteId: "b", dependentId: "c" },
  ],
};

const withLessons = (
  state: PlanningState,
  lessons: PlanningState["lessons"],
  goals = state.goals
): PlanningState => ({ ...state, lessons, goals });

describe("orderFlagDelta", () => {
  it("gives nothing added or cleared when the order flags are the same", () => {
    expect(orderFlagDelta(current, current)).toEqual({
      added: [],
      cleared: [],
    });
  });

  it("adds an Order Violation for a goal whose prerequisite now comes later", () => {
    const swapped = withLessons(current, [
      { id: "l2", sectionId: "s1", title: "L2" },
      { id: "l1", sectionId: "s1", title: "L1" },
      { id: "l3", sectionId: "s2", title: "L3" },
    ]);
    expect(orderFlagDelta(current, swapped)).toEqual({
      added: [{ kind: "order-violation", goalId: "b", prerequisiteId: "a" }],
      cleared: [],
    });
  });

  it("clears an Order Violation a move fixes, and adds the ones it makes", () => {
    const flagged = withLessons(current, [
      { id: "l2", sectionId: "s1", title: "L2" },
      { id: "l1", sectionId: "s1", title: "L1" },
      { id: "l3", sectionId: "s2", title: "L3" },
    ]);
    const moved = withLessons(
      flagged,
      [
        { id: "l3", sectionId: "s1", title: "L3" },
        { id: "l1", sectionId: "s1", title: "L1" },
        { id: "l2", sectionId: "s1", title: "L2" },
      ],
      [goal("a", "l1", "s1"), goal("b", "l2", "s1"), goal("c", "l3", "s1")]
    );
    expect(orderFlagDelta(flagged, moved)).toEqual({
      added: [{ kind: "order-violation", goalId: "c", prerequisiteId: "b" }],
      cleared: [{ kind: "order-violation", goalId: "b", prerequisiteId: "a" }],
    });
  });
});

describe("orderFlagChange", () => {
  it("reads 'no flag change' when nothing is added or cleared", () => {
    expect(orderFlagChange({ added: [], cleared: [] })).toBe("no flag change");
  });

  it("counts the order flags added and cleared", () => {
    const flag = (goalId: string) => ({
      kind: "order-violation" as const,
      goalId,
      prerequisiteId: "p",
    });
    expect(
      orderFlagChange({ added: [flag("a")], cleared: [flag("b"), flag("c")] })
    ).toBe("+1 Order violation, -2 Order violations");
    expect(orderFlagChange({ added: [], cleared: [flag("b")] })).toBe(
      "-1 Order violation"
    );
  });
});

describe("previewOrderFlags", () => {
  it("marks each goal a move would flag as added, and each goal it would clear of every flag as cleared", () => {
    const twice: PlanningState = {
      ...current,
      dependencies: [
        ...current.dependencies,
        { prerequisiteId: "a", dependentId: "c" },
      ],
    };
    const toStart = {
      kind: "move-to-section" as const,
      lessonIds: ["l3"],
      targetSectionId: "s1",
      beforeLessonId: "l1",
    };
    const preview = previewOrderFlags(twice, toStart);
    expect(orderFlagChange(preview.delta)).toBe("+2 Order violations");
    expect([...preview.goals]).toEqual([
      ["c", { added: ["order-violation"], cleared: [] }],
    ]);
  });

  it("does not mark a goal cleared while one of its order flags stays", () => {
    const state: PlanningState = {
      ...current,
      lessons: [
        { id: "l2", sectionId: "s1", title: "L2" },
        { id: "l1", sectionId: "s1", title: "L1" },
        { id: "l3", sectionId: "s2", title: "L3" },
      ],
      dependencies: [
        { prerequisiteId: "a", dependentId: "b" },
        { prerequisiteId: "c", dependentId: "b" },
      ],
    };
    const preview = previewOrderFlags(state, {
      kind: "reorder",
      sectionId: "s1",
      lessonIds: ["l1", "l2"],
    });
    expect(preview.delta.cleared).toEqual([
      { kind: "order-violation", goalId: "b", prerequisiteId: "a" },
    ]);
    expect([...preview.goals]).toEqual([]);
  });

  it("marks a goal cleared when the move clears its every order flag", () => {
    const state: PlanningState = {
      ...current,
      lessons: [
        { id: "l2", sectionId: "s1", title: "L2" },
        { id: "l1", sectionId: "s1", title: "L1" },
        { id: "l3", sectionId: "s2", title: "L3" },
      ],
    };
    const preview = previewOrderFlags(state, {
      kind: "reorder",
      sectionId: "s1",
      lessonIds: ["l1", "l2"],
    });
    expect([...preview.goals]).toEqual([
      ["b", { added: [], cleared: ["order-violation"] }],
    ]);
  });
});
