import { describe, expect, it } from "vitest";
import { atom } from "tldraw";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
} from "@/packages/planning-diagram/store";
import { createLessonDependencySync } from "./lesson-dependency-sync";

const seed: PlanningSeed = {
  sections: [{ id: "s1", title: "Synthetic Section" }],
  lessons: [
    { id: "l1", sectionId: "s1", title: "First" },
    { id: "l2", sectionId: "s1", title: "Second", dependencies: [] },
  ],
  goals: [
    { id: "a", lessonId: "l1", sectionId: null, title: "A", priority: 2 },
    { id: "b", lessonId: "l2", sectionId: null, title: "B", priority: 2 },
  ],
  dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
};

const setUp = () => {
  let n = 0;
  const store = createInMemoryPlanningStore(seed, { newId: () => `id${n++}` });
  const state = atom("state", store.getState());
  store.subscribe(() => state.set(store.getState()));
  const sync = createLessonDependencySync(store, state);
  const dependenciesOf = (lessonId: string) =>
    store.getState().lessons.find((l) => l.id === lessonId)?.dependencies;
  return { store, sync, dependenciesOf };
};

describe("createLessonDependencySync", () => {
  it("writes nothing until the previewed changes are confirmed", () => {
    const { sync, dependenciesOf } = setUp();

    sync.open();

    expect(sync.preview.get()).toEqual([
      { lessonId: "l2", dependencies: ["l1"], added: ["l1"], removed: [] },
    ]);
    expect(dependenciesOf("l2")).toEqual([]);

    sync.cancel();

    expect(sync.preview.get()).toBeNull();
    expect(dependenciesOf("l2")).toEqual([]);
  });

  it("confirms, then undoes back to what each Lesson held", () => {
    const { sync, dependenciesOf } = setUp();
    sync.open();

    sync.confirm();

    expect(dependenciesOf("l2")).toEqual(["l1"]);
    expect(sync.canUndo.get()).toBe(true);

    sync.undo();

    expect(dependenciesOf("l2")).toEqual([]);
    expect(sync.canUndo.get()).toBe(false);
  });

  it("can't undo once a synced Lesson's dependencies change again, so a later edit isn't overwritten", () => {
    const { store, sync, dependenciesOf } = setUp();
    sync.open();
    sync.confirm();

    store.setLessonDependencies("l2", ["l1", "l3"]);

    expect(sync.canUndo.get()).toBe(false);
    sync.undo();
    expect(dependenciesOf("l2")).toEqual(["l1", "l3"]);
  });
});
