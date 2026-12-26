import { describe, expect, it } from "vitest";
import { withoutStaleGoalArrows } from "./stored-goal-arrows";

const shape = (id: string, type: string, props: object = {}) => ({
  [id]: { typeName: "shape", id, type, x: 0, y: 0, props },
});

const goal = (id: string, goalId: string) =>
  shape(id, "cvm-learning-goal", { goalId });

const arrow = (id: string, props: object = {}) => shape(id, "arrow", props);

const binding = (
  id: string,
  fromId: string,
  toId: string,
  terminal: "start" | "end"
) => ({
  [id]: {
    typeName: "binding",
    id,
    type: "arrow",
    fromId,
    toId,
    props: { terminal },
  },
});

const goalArrow = (
  id: string,
  from: string,
  to: string,
  props: object = {}
) => ({
  ...arrow(id, props),
  ...binding(`binding:${id}-start`, id, from, "start"),
  ...binding(`binding:${id}-end`, id, to, "end"),
});

const document = (
  store: Record<string, unknown>
): { store: Record<string, unknown>; schema: unknown } => ({
  store: {
    "document:document": { typeName: "document", id: "document:document" },
    ...store,
  },
  schema: { schemaVersion: 2, sequences: {} },
});

const goalsAndNote = {
  ...goal("shape:a", "a"),
  ...goal("shape:b", "b"),
  ...goal("shape:c", "c"),
  ...shape("shape:note", "text"),
};

const ab = { prerequisiteId: "a", dependentId: "b" };

describe("withoutStaleGoalArrows", () => {
  it("keeps an arrow whose dependency exists as it was stored, bend and all", () => {
    const saved = document({
      ...goalsAndNote,
      ...goalArrow("shape:ab", "shape:a", "shape:b", { bend: 120 }),
      ...goalArrow("shape:ab-elbow", "shape:a", "shape:b", {
        kind: "elbow",
        elbowMidPoint: 0.3,
      }),
    });

    const loaded = withoutStaleGoalArrows(saved, [ab]);

    expect(loaded.store["shape:ab"]).toEqual(saved.store["shape:ab"]);
    expect(loaded.store["binding:shape:ab-start"]).toBeDefined();
    expect(loaded.store["binding:shape:ab-end"]).toBeDefined();
  });

  it("drops an arrow whose dependency is gone, and both its bindings", () => {
    const saved = document({
      ...goalsAndNote,
      ...goalArrow("shape:ab", "shape:a", "shape:b", { bend: 120 }),
      ...goalArrow("shape:bc", "shape:b", "shape:c", { bend: -40 }),
    });

    expect(withoutStaleGoalArrows(saved, [ab])).toEqual(
      document({
        ...goalsAndNote,
        ...goalArrow("shape:ab", "shape:a", "shape:b", { bend: 120 }),
      })
    );
  });

  it("keeps one arrow per dependency, the first stored", () => {
    const saved = document({
      ...goalsAndNote,
      ...goalArrow("shape:ab", "shape:a", "shape:b", { bend: 120 }),
      ...goalArrow("shape:ab-again", "shape:a", "shape:b"),
    });

    expect(withoutStaleGoalArrows(saved, [ab])).toEqual(
      document({
        ...goalsAndNote,
        ...goalArrow("shape:ab", "shape:a", "shape:b", { bend: 120 }),
      })
    );
  });

  it("reads a dependency's direction from the arrow's ends", () => {
    const saved = document({
      ...goalsAndNote,
      ...goalArrow("shape:ba", "shape:b", "shape:a"),
    });

    expect(withoutStaleGoalArrows(saved, [ab])).toEqual(document(goalsAndNote));
  });

  it("keeps an arrow from a goal to a note, to nothing, or between notes", () => {
    const free = {
      ...goalsAndNote,
      ...arrow("shape:to-note"),
      ...binding("binding:tn-start", "shape:to-note", "shape:a", "start"),
      ...binding("binding:tn-end", "shape:to-note", "shape:note", "end"),
      ...arrow("shape:to-nothing"),
      ...binding("binding:tx-start", "shape:to-nothing", "shape:b", "start"),
      ...arrow("shape:unbound"),
    };

    expect(withoutStaleGoalArrows(document(free), [])).toEqual(document(free));
  });

  it("leaves a document with nothing to drop as it is", () => {
    const saved = document({
      ...goalsAndNote,
      ...goalArrow("shape:ab", "shape:a", "shape:b", { bend: 120 }),
    });

    expect(withoutStaleGoalArrows(saved, [ab])).toBe(saved);
  });
});
