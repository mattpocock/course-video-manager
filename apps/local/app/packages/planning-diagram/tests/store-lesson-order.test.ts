import { describe, expect, it } from "vitest";
import { createInMemoryPlanningStore } from "@/packages/planning-diagram/store";

const lessons = [
  { id: "l1", sectionId: "s1", title: "One" },
  { id: "m1", sectionId: "s2", title: "Elsewhere" },
  { id: "l2", sectionId: "s1", title: "Two" },
  { id: "l3", sectionId: "s1", title: "Three" },
];
const goals = [
  { id: "a", lessonId: "l2", sectionId: "s1", title: "Read", priority: 2 },
  { id: "b", lessonId: "l1", sectionId: "s1", title: "Write", priority: 2 },
];

const makeStore = () =>
  createInMemoryPlanningStore(
    {
      sections: [
        { id: "s1", title: "Basics" },
        { id: "s2", title: "Advanced" },
      ],
      lessons,
      goals,
      dependencies: [],
    },
    { newId: () => "new" }
  );

const order = (store: ReturnType<typeof makeStore>, sectionId: string) =>
  store
    .getState()
    .lessons.filter((l) => l.sectionId === sectionId)
    .map((l) => l.id);

describe("a Section's Lesson order", () => {
  it("puts a Section's Lessons in a new order, leaving other Sections and goals alone", () => {
    const store = makeStore();

    expect(store.reorderLessons("s1", ["l3", "l1", "l2"])).toEqual({
      ok: true,
    });

    expect(order(store, "s1")).toEqual(["l3", "l1", "l2"]);
    expect(order(store, "s2")).toEqual(["m1"]);
    expect(store.getState().goals).toEqual(goals);
  });

  it("changes nothing given the order the Section already has", () => {
    const store = makeStore();
    let changes = 0;
    store.subscribe(() => changes++);

    expect(store.reorderLessons("s1", ["l1", "l2", "l3"])).toEqual({
      ok: true,
    });

    expect(changes).toBe(0);
  });

  it("refuses an order that isn't exactly the Section's Lessons, or a Section it doesn't have", () => {
    const store = makeStore();

    expect(store.reorderLessons("s1", ["l3", "m1", "l2"])).toEqual({
      ok: false,
      reason: "missing-lesson",
      lessonId: "m1",
    });
    expect(store.reorderLessons("s1", ["l3", "l2"])).toEqual({
      ok: false,
      reason: "missing-lesson",
      lessonId: "l1",
    });
    expect(store.reorderLessons("gone", [])).toEqual({
      ok: false,
      reason: "missing-section",
      sectionId: "gone",
    });
    expect(store.getState().lessons).toEqual(lessons);
  });
});
