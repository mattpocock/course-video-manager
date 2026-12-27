import { describe, expect, it } from "vitest";
import {
  createDatabasePlanningStore,
  type SectionWrite,
  type SectionWriteAnswer,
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
  sections: [
    { id: "s1", title: "Basics" },
    { id: "s2", title: "Generics" },
  ],
  lessons: [{ id: "lesson-s1", sectionId: "s1", title: "Reading types" }],
  goals: [goal("a"), goal("b"), goal("c")],
  dependencies: [],
};

let ids = 0;
function openPage(
  answerInsteadAndReadTheSeedBack?: (
    write: SectionWrite
  ) => SectionWriteAnswer | null
) {
  const writes: SectionWrite[] = [];
  const refusals: string[] = [];
  let reads = 0;
  const store = createDatabasePlanningStore({
    seed,
    newId: () => `new-${++ids}`,
    database: {
      write: () => Promise.resolve({ ok: true }),
      writeDependency: () => Promise.resolve({ ok: true }),
      writeSection(write) {
        writes.push(write);
        const saved: SectionWriteAnswer =
          write.type === "add-section"
            ? { ok: true, sectionId: `saved-${write.section.id}` }
            : write.type === "add-lesson"
              ? { ok: true, lessonId: `saved-${write.lesson.id}` }
              : { ok: true };
        return Promise.resolve(
          answerInsteadAndReadTheSeedBack?.(write) ?? saved
        );
      },
    },
    onRefused: (message) => refusals.push(message),
    onLoopRefused: () => {},
    onFailed: () => {},
    revalidate: () => {
      reads++;
      if (answerInsteadAndReadTheSeedBack) store.adoptDatabase(seed);
    },
  });
  return { store, db: { writes }, refusals, reads: () => reads };
}

describe("moving Lessons in a Planning store whose goals live in the database", () => {
  it("moves a Lesson down at once and saves its Section's new Lesson order", async () => {
    const page = openPage();
    const added = page.store.addLesson({ sectionId: "s1", title: "Later" });
    if (!added.ok) throw new Error("not added");

    page.store.moveLesson("lesson-s1", "down");

    expect(page.store.getState().lessons.map((l) => l.title)).toEqual([
      "Later",
      "Reading types",
    ]);
    await page.store.settled();
    expect(page.db.writes.at(-1)).toEqual({
      type: "reorder-lessons",
      sectionId: "s1",
      lessonIds: [`saved-${added.lesson.id}`, "lesson-s1"],
    });
  });

  it("sends nothing moving the only Lesson of a Section up", async () => {
    const page = openPage();

    page.store.moveLesson("lesson-s1", "up");

    await page.store.settled();
    expect(page.db.writes).toEqual([]);
  });

  it("reorders a Section at once and saves its new Lesson order under saved ids", async () => {
    const page = openPage();
    const added = page.store.addLesson({ sectionId: "s1", title: "Later" });
    if (!added.ok) throw new Error("not added");
    await page.store.settled();

    page.store.reorderLessons("s1", [added.lesson.id, "lesson-s1"]);

    expect(page.store.getState().lessons.map((l) => l.title)).toEqual([
      "Later",
      "Reading types",
    ]);
    await page.store.settled();
    expect(page.db.writes.at(-1)).toEqual({
      type: "reorder-lessons",
      sectionId: "s1",
      lessonIds: [`saved-${added.lesson.id}`, "lesson-s1"],
    });
  });

  it("sends nothing reordering a Section into the order it has", async () => {
    const page = openPage();

    page.store.reorderLessons("s1", ["lesson-s1"]);

    await page.store.settled();
    expect(page.db.writes).toEqual([]);
  });

  it("moves a Lesson to another Section at once, its goals with it, and saves it at the end there", async () => {
    const page = openPage();
    const section = page.store.addSection({ title: "Fresh" });
    if (!section.ok) throw new Error("not added");

    page.store.moveLessonToSection("lesson-s1", section.section.id);

    expect(page.store.getState().goals.map((g) => g.sectionId)).toEqual([
      section.section.id,
      section.section.id,
      section.section.id,
    ]);
    await page.store.settled();
    expect(page.db.writes.at(-1)).toEqual({
      type: "move-lesson-to-section",
      lessonId: "lesson-s1",
      targetSectionId: `saved-${section.section.id}`,
    });
  });

  it("sends nothing moving a Lesson to the Section it's in", async () => {
    const page = openPage();

    page.store.moveLessonToSection("lesson-s1", "s1");

    await page.store.settled();
    expect(page.db.writes).toEqual([]);
  });

  it("moves a new Lesson into a new Section under both saved ids", async () => {
    const page = openPage();
    const lesson = page.store.addLesson({ sectionId: "s1", title: "Later" });
    const section = page.store.addSection({ title: "Fresh" });
    if (!lesson.ok || !section.ok) throw new Error("not added");

    page.store.moveLessonToSection(lesson.lesson.id, section.section.id);

    await page.store.settled();
    expect(page.db.writes.at(-1)).toEqual({
      type: "move-lesson-to-section",
      lessonId: `saved-${lesson.lesson.id}`,
      targetSectionId: `saved-${section.section.id}`,
    });
  });

  it("moves a Lesson into another Section before a Lesson there, saves it with that anchor, and reads the database back once it lands", async () => {
    const page = openPage();
    const section = page.store.addSection({ title: "Fresh" });
    if (!section.ok) throw new Error("not added");
    const there = page.store.addLesson({
      sectionId: section.section.id,
      title: "Already there",
    });
    if (!there.ok) throw new Error("not added");
    await page.store.settled();
    const readsBefore = page.reads();

    page.store.moveLessonToSection(
      "lesson-s1",
      section.section.id,
      there.lesson.id
    );

    expect(
      page.store
        .getState()
        .lessons.filter((l) => l.sectionId === section.section.id)
        .map((l) => l.title)
    ).toEqual(["Reading types", "Already there"]);
    await page.store.settled();
    expect(page.db.writes.at(-1)).toEqual({
      type: "move-lesson-to-section",
      lessonId: "lesson-s1",
      targetSectionId: `saved-${section.section.id}`,
      beforeLessonId: `saved-${there.lesson.id}`,
    });
    expect(page.reads()).toBe(readsBefore + 1);
  });

  it("puts a refused move back in its old Section and place, and says why", async () => {
    const page = openPage((write) =>
      write.type === "move-lesson-to-section"
        ? { ok: false, refused: "Changed elsewhere" }
        : null
    );

    page.store.moveLessonToSection("lesson-s1", "s2", null);
    await page.store.settled();

    expect(page.refusals).toEqual(["Changed elsewhere"]);
    expect(page.store.getState().lessons).toEqual(seed.lessons);
    expect(page.store.getState().goals.map((g) => g.sectionId)).toEqual([
      "s1",
      "s1",
      "s1",
    ]);
  });
});
