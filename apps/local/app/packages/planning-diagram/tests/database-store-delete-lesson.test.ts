import { describe, expect, it } from "vitest";
import {
  createDatabasePlanningStore,
  type GoalWrite,
  type SectionWrite,
} from "@/packages/planning-diagram/database-store";
import type { PlanningSeed } from "@/packages/planning-diagram/store";

const goal = (id: string) => ({
  id,
  lessonId: "lesson-s1",
  sectionId: "s1",
  title: `Synthetic goal ${id}`,
  priority: 2,
});

const seed: PlanningSeed = {
  sections: [{ id: "s1", title: "Basics" }],
  lessons: [{ id: "lesson-s1", sectionId: "s1", title: "Reading types" }],
  goals: [goal("a"), goal("b")],
  dependencies: [],
};

function openPage() {
  const writes: (GoalWrite | SectionWrite)[] = [];
  const store = createDatabasePlanningStore({
    seed,
    newId: () => `new-${writes.length + 1}`,
    database: {
      write: (write) => {
        writes.push(write);
        return Promise.resolve({ ok: true });
      },
      writeSection: (write) => {
        writes.push(write);
        return Promise.resolve(
          write.type === "add-lesson"
            ? { ok: true, lessonId: `saved-${write.lesson.id}` }
            : { ok: true }
        );
      },
      writeDependency: () => Promise.resolve({ ok: true }),
    },
    onRefused: () => {},
    onLoopRefused: () => {},
    onFailed: () => {},
    revalidate: () => {},
  });
  return { store, writes };
}

describe("deleting a Lesson in a Planning store whose goals live in the database", () => {
  it("deletes the Lesson at once, freeing its goals, and saves the delete", async () => {
    const page = openPage();

    expect(page.store.deleteLesson("lesson-s1")).toEqual({ ok: true });

    expect(page.store.getState().lessons).toEqual([]);
    expect(page.store.getState().goals.map((g) => g.lessonId)).toEqual([
      null,
      null,
    ]);
    await page.store.settled();
    expect(page.writes).toEqual([
      { type: "delete-lesson", lessonId: "lesson-s1" },
    ]);
  });

  it("deletes a new Lesson under its saved id", async () => {
    const page = openPage();
    const added = page.store.addLesson({ sectionId: "s1", title: "Later" });
    if (!added.ok) throw new Error("not added");

    page.store.deleteLesson(added.lesson.id);

    await page.store.settled();
    expect(page.writes.at(-1)).toEqual({
      type: "delete-lesson",
      lessonId: `saved-${added.lesson.id}`,
    });
  });

  it("sends nothing deleting a Lesson it doesn't have", async () => {
    const page = openPage();

    page.store.deleteLesson("gone");

    await page.store.settled();
    expect(page.writes).toEqual([]);
  });
});
