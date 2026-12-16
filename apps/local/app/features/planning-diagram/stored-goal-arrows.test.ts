import { describe, expect, it } from "vitest";
import { withoutGoalArrows } from "./stored-goal-arrows";

const shape = (id: string, type: string) => ({
  [id]: { typeName: "shape", id, type, x: 0, y: 0, props: {} },
});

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

const document = (store: Record<string, unknown>) => ({
  store: {
    "document:document": { typeName: "document", id: "document:document" },
    ...store,
  },
  schema: { schemaVersion: 2, sequences: {} },
});

const goalsAndNote = {
  ...shape("shape:a", "cvm-learning-goal"),
  ...shape("shape:b", "cvm-learning-goal"),
  ...shape("shape:note", "text"),
};

describe("withoutGoalArrows", () => {
  it("drops an arrow between two goal boxes and both its bindings", () => {
    const saved = document({
      ...goalsAndNote,
      ...shape("shape:ab", "arrow"),
      ...binding("binding:ab-start", "shape:ab", "shape:a", "start"),
      ...binding("binding:ab-end", "shape:ab", "shape:b", "end"),
    });

    expect(withoutGoalArrows(saved)).toEqual(document(goalsAndNote));
  });

  it("keeps an arrow from a goal to a note, to nothing, or between notes", () => {
    const free = {
      ...goalsAndNote,
      ...shape("shape:to-note", "arrow"),
      ...binding("binding:tn-start", "shape:to-note", "shape:a", "start"),
      ...binding("binding:tn-end", "shape:to-note", "shape:note", "end"),
      ...shape("shape:to-nothing", "arrow"),
      ...binding("binding:tx-start", "shape:to-nothing", "shape:b", "start"),
      ...shape("shape:unbound", "arrow"),
    };

    expect(withoutGoalArrows(document(free))).toEqual(document(free));
  });

  it("leaves a document with nothing to drop as it is", () => {
    const saved = document(goalsAndNote);

    expect(withoutGoalArrows(saved)).toBe(saved);
  });
});
