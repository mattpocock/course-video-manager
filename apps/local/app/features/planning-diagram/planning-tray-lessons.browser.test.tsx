import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react/pure";
import { page, userEvent } from "@vitest/browser/context";
import { removeStoredByPrefix } from "@/hooks/use-local-storage";
import { createDatabasePlanningStore } from "@/packages/planning-diagram/database-store";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
} from "@/packages/planning-diagram/store";
import { goalBoxes, lessonBoxes } from "./canvas-facts";
import {
  arrowCount,
  boxOf,
  editor,
  mountPlanningCanvas,
  nextFrame,
  nextId,
  openDiagramOn,
  runtime,
} from "./planning-canvas-harness";
import { PlanningTray } from "./planning-tray";
import { createTrayFolding } from "./tray-folding";

mountPlanningCanvas();

const COURSE = "tray-lessons-course";

const trayLessonSeed: PlanningSeed = {
  sections: [
    { id: "section-1", title: "Synthetic Section" },
    { id: "section-2", title: "Second Synthetic Section" },
  ],
  lessons: [
    { id: "lesson-1", sectionId: "section-1", title: "Synthetic Lesson" },
    { id: "lesson-2", sectionId: "section-1", title: "Second Lesson" },
    { id: "lesson-3", sectionId: "section-2", title: "Third Lesson" },
  ],
  goals: [
    {
      id: "a",
      lessonId: "lesson-1",
      sectionId: "section-1",
      title: "Read a synthetic annotation",
      priority: 2,
    },
    {
      id: "b",
      lessonId: "lesson-1",
      sectionId: "section-1",
      title: "Write a synthetic generic",
      priority: 2,
    },
    {
      id: "c",
      lessonId: "lesson-3",
      sectionId: "section-2",
      title: "Infer a synthetic return",
      priority: 2,
    },
    {
      id: "free",
      lessonId: null,
      sectionId: null,
      title: "Name a synthetic idea",
      priority: 2,
    },
  ],
  dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
};

const current = () => {
  if (!runtime) throw new Error("no runtime");
  return runtime;
};

let tray: { unmount: () => void } | null = null;
afterEach(() => {
  tray?.unmount();
  tray = null;
  removeStoredByPrefix([`planning-diagram:${COURSE}:`]);
});

const showTray = () => {
  tray = render(
    <div
      style={{ position: "fixed", top: 0, right: 0, bottom: 0, zIndex: 1000 }}
    >
      <PlanningTray runtime={current()} folding={createTrayFolding(COURSE)} />
    </div>
  );
};

const inTray = () => page.getByRole("complementary");

const openWithEverythingUnplaced = async () => {
  const store = createInMemoryPlanningStore(trayLessonSeed, { newId: nextId });
  await openDiagramOn(store);
  current().unplace(goalBoxes(editor).map((box) => box.id));
  await nextFrame();
  showTray();
  return store;
};

const lessonBoxOf = (lessonId: string) =>
  lessonBoxes(editor).find((box) => box.props.lessonId === lessonId);

const bounds = (shapeId: Parameters<typeof editor.getShapePageBounds>[0]) => {
  const found = editor.getShapePageBounds(shapeId);
  if (!found) throw new Error("no bounds");
  return found;
};

describe("the tray, in the Course's order", () => {
  it("lists No Lesson first, then each Section, its Lessons, and each Lesson's goals", async () => {
    await openWithEverythingUnplaced();

    const headings = inTray().getByRole("heading").elements();
    expect(headings.map((h) => h.textContent)).toEqual([
      "Unplaced goals",
      "No Lesson",
      "Synthetic Section",
      "Synthetic Lesson",
      "Second Lesson",
      "Second Synthetic Section",
      "Third Lesson",
    ]);
    const lesson = inTray().getByRole("region", { name: "Synthetic Lesson" });
    expect(
      lesson
        .getByRole("button")
        .elements()
        .map((b) => b.textContent)
    ).toEqual(["Read a synthetic annotationP2", "Write a synthetic genericP2"]);
    await expect
      .element(
        inTray()
          .getByRole("region", { name: "Third Lesson" })
          .getByRole("button", { name: "Infer a synthetic return" })
      )
      .toBeInTheDocument();
    await expect
      .element(
        inTray()
          .getByRole("region", { name: "No Lesson" })
          .getByRole("button", { name: "Name a synthetic idea" })
      )
      .toBeInTheDocument();
  });

  it("counts a Section's goals through its Lessons", async () => {
    await openWithEverythingUnplaced();
    current().placeGoal("a");
    await nextFrame();

    const header = inTray()
      .getByRole("heading", { name: "Synthetic Section", exact: true })
      .element().parentElement;
    expect(header?.textContent).toBe("Synthetic Section1/2");
  });

  it("keeps a placed Lesson heading its unplaced goals, marked as placed, and drops it once they're all placed", async () => {
    await openWithEverythingUnplaced();
    current().placeLesson("lesson-1");
    await nextFrame();
    current().unplace([boxOf("a").id]);
    await nextFrame();

    const lesson = inTray().getByRole("region", { name: "Synthetic Lesson" });
    await expect
      .element(lesson.getByText("Placed", { exact: true }))
      .toBeInTheDocument();
    await expect
      .element(
        lesson.getByRole("button", { name: "Read a synthetic annotation" })
      )
      .toBeInTheDocument();
    await expect
      .element(
        inTray()
          .getByRole("region", { name: "Second Lesson" })
          .getByText("Placed", { exact: true })
      )
      .not.toBeInTheDocument();

    current().placeGoal("a");
    await nextFrame();
    await expect
      .element(inTray().getByRole("region", { name: "Synthetic Lesson" }))
      .not.toBeInTheDocument();
  });

  it("hides a folded Section's Lessons and their goals", async () => {
    await openWithEverythingUnplaced();

    await inTray()
      .getByRole("button", { name: "Fold Synthetic Section", exact: true })
      .click();

    await expect
      .element(inTray().getByRole("heading", { name: "Synthetic Lesson" }))
      .not.toBeInTheDocument();
    await expect
      .element(
        inTray().getByRole("button", { name: "Write a synthetic generic" })
      )
      .not.toBeInTheDocument();
    await expect
      .element(inTray().getByRole("heading", { name: "Third Lesson" }))
      .toBeInTheDocument();
  });
});

describe("placing a Lesson from the tray", () => {
  it("places its box with its unplaced goals inside it, and their arrows", async () => {
    await openWithEverythingUnplaced();

    current().placeLesson("lesson-1", { x: 2000, y: 2000 });
    await nextFrame();
    await nextFrame();
    await nextFrame();

    const box = lessonBoxOf("lesson-1");
    if (!box) throw new Error("no Lesson box");
    expect({ x: box.x, y: box.y }).toEqual({ x: 2000, y: 2000 });
    const outer = bounds(box.id);
    for (const goalId of ["a", "b"]) {
      expect(outer.contains(bounds(boxOf(goalId).id))).toBe(true);
    }
    expect(
      goalBoxes(editor)
        .map((g) => g.props.goalId)
        .sort()
    ).toEqual(["a", "b"]);
    expect(arrowCount()).toBe(1);
    await expect
      .element(inTray().getByRole("region", { name: "Synthetic Lesson" }))
      .not.toBeInTheDocument();
  });

  it("starts the drag with the Lesson's id", async () => {
    await openWithEverythingUnplaced();
    const row = inTray()
      .getByRole("region", { name: "Second Lesson" })
      .getByRole("heading", { name: "Second Lesson" })
      .element()
      .closest("[draggable=true]");
    if (!row) throw new Error("no draggable Lesson row");
    const dataTransfer = new DataTransfer();

    row.dispatchEvent(
      new DragEvent("dragstart", { bubbles: true, dataTransfer })
    );

    expect(dataTransfer.getData("application/x-cvm-lesson")).toBe("lesson-2");
  });

  it("places a Lesson in view when its row is clicked", async () => {
    await openWithEverythingUnplaced();

    await inTray().getByRole("heading", { name: "Third Lesson" }).click();

    expect(lessonBoxOf("lesson-3")).toBeDefined();
    expect(goalBoxes(editor).map((g) => g.props.goalId)).toEqual(["c"]);
  });
});

describe("Add Lesson in a Section header's menu", () => {
  it("adds a Lesson at the end of the Section, named in a dialog, and lists it ready to drag", async () => {
    const store = await openWithEverythingUnplaced();

    await userEvent.click(
      inTray().getByRole("heading", { name: "Synthetic Section", exact: true }),
      { button: "right" }
    );
    await page
      .getByRole("menuitem", { name: "Add Lesson", exact: true })
      .click();
    await page.getByLabelText("Title").fill("Fourth Synthetic Lesson");
    await page.getByRole("button", { name: "Add Lesson" }).click();

    expect(
      store
        .getState()
        .lessons.filter((l) => l.sectionId === "section-1")
        .map((l) => l.title)
    ).toEqual(["Synthetic Lesson", "Second Lesson", "Fourth Synthetic Lesson"]);
    await expect
      .element(
        inTray().getByRole("heading", { name: "Fourth Synthetic Lesson" })
      )
      .toBeInTheDocument();
    const headings = inTray().getByRole("heading").elements();
    expect(headings.map((h) => h.textContent)).toEqual([
      "Unplaced goals",
      "No Lesson",
      "Synthetic Section",
      "Synthetic Lesson",
      "Second Lesson",
      "Fourth Synthetic Lesson",
      "Second Synthetic Section",
      "Third Lesson",
    ]);
    expect(
      inTray()
        .getByRole("heading", { name: "Fourth Synthetic Lesson" })
        .element()
        .closest("[draggable=true]")
    ).not.toBeNull();
  });

  it("keeps a box placed before the database answers naming the Lesson by its saved id", async () => {
    let answer: (lessonId: string) => void = () => {};
    const store = createDatabasePlanningStore({
      seed: trayLessonSeed,
      newId: nextId,
      database: {
        write: () => Promise.resolve({ ok: true }),
        writeDependency: () => Promise.resolve({ ok: true }),
        writeSection: (write) =>
          write.type === "add-lesson"
            ? new Promise((resolve) => {
                answer = (lessonId) => resolve({ ok: true, lessonId });
              })
            : Promise.resolve({ ok: true }),
      },
      onRefused: () => {},
      onLoopRefused: () => {},
      onFailed: () => {},
      revalidate: () => {},
    });
    await openDiagramOn(store);
    const added = store.addLesson({ sectionId: "section-2", title: "Fresh" });
    if (!added.ok) throw new Error("not added");

    current().placeLesson(added.lesson.id);
    await nextFrame();
    answer("saved-fresh");
    await store.settled();
    await nextFrame();

    expect(lessonBoxOf("saved-fresh")).toBeDefined();
    expect(current().drift.get().deletedLessonBoxes).toEqual([]);
  });
});
