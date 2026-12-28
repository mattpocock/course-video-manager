import { describe, expect, it } from "vitest";
import { notesAndDrawingsOf } from "./planning-notes-and-drawings.js";

const shape = (
  id: string,
  type: string,
  at: { x?: number; y?: number; parentId?: string } = {}
) => ({
  [id]: {
    typeName: "shape",
    id,
    type,
    parentId: at.parentId ?? "page:page",
    x: at.x ?? 0,
    y: at.y ?? 0,
    props: {},
  },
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

const documentRecord = (meta: Record<string, unknown> = {}) => ({
  "document:document": {
    typeName: "document",
    id: "document:document",
    meta,
  },
});

const document = (
  store: Record<string, unknown>,
  meta: Record<string, unknown> = {}
) => ({
  store: { ...documentRecord(meta), ...store },
  schema: { schemaVersion: 2, sequences: {} },
});

const goals = {
  ...shape("shape:goal-a", "cvm-learning-goal"),
  ...shape("shape:goal-b", "cvm-learning-goal"),
};
const note = shape("shape:note", "text", { x: 5, y: 6 });

describe("notesAndDrawingsOf", () => {
  it("drops goal and Lesson boxes, and an arrow between two goals with its bindings", () => {
    const saved = document({
      ...goals,
      ...shape("shape:lesson-l", "cvm-lesson"),
      ...note,
      ...shape("shape:ab", "arrow"),
      ...binding("binding:ab-start", "shape:ab", "shape:goal-a", "start"),
      ...binding("binding:ab-end", "shape:ab", "shape:goal-b", "end"),
    });

    expect(notesAndDrawingsOf(saved)).toEqual(document(note));
  });

  it("keeps a free arrow, and its binding to a box, which binds again wherever the box is drawn", () => {
    const free = {
      ...shape("shape:to-note", "arrow"),
      ...binding("binding:tn-start", "shape:to-note", "shape:goal-a", "start"),
      ...binding("binding:tn-end", "shape:to-note", "shape:note", "end"),
      ...shape("shape:to-nothing", "arrow"),
      ...binding("binding:tx-start", "shape:to-nothing", "shape:goal-b", "end"),
      ...shape("shape:rect", "geo"),
      ...shape("shape:scrawl", "draw"),
    };

    expect(
      notesAndDrawingsOf(document({ ...goals, ...note, ...free }))
    ).toEqual(document({ ...note, ...free }));
  });

  it("moves a shape that sat inside a box onto the box's parent, where it was on screen", () => {
    const saved = document({
      ...shape("shape:lesson-l", "cvm-lesson", { x: 100, y: 200 }),
      ...shape("shape:goal-a", "cvm-learning-goal", {
        x: 10,
        y: 20,
        parentId: "shape:lesson-l",
      }),
      ...shape("shape:sticky", "note", {
        x: 1,
        y: 2,
        parentId: "shape:goal-a",
      }),
    });

    expect(notesAndDrawingsOf(saved)).toEqual(
      document(shape("shape:sticky", "note", { x: 111, y: 222 }))
    );
  });

  it("drops the per-session undo state and Section colours from the document's meta", () => {
    const saved = document(note, {
      trayDeletion: { step: 1, goals: [] },
      lessonChanges: { step: 1, goalLessons: [], lessonPriorities: [] },
      sectionColours: { s: "pink" },
      kept: true,
    });

    expect(notesAndDrawingsOf(saved)).toEqual(document(note, { kept: true }));
  });

  it("returns notes and drawings, or anything that isn't a document, as they are", () => {
    const saved = document(note);

    expect(notesAndDrawingsOf(saved)).toBe(saved);
    expect(notesAndDrawingsOf(null)).toBe(null);
    expect(notesAndDrawingsOf({ store: "nope" })).toEqual({ store: "nope" });
  });
});
