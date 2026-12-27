import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react/pure";
import { page, userEvent } from "@vitest/browser/context";
import { removeStoredByPrefix } from "@/hooks/use-local-storage";
import {
  createDatabasePlanningStore,
  type SectionWrite,
  type SectionWriteAnswer,
} from "@/packages/planning-diagram/database-store";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
  type PlanningStore,
} from "@/packages/planning-diagram/store";
import { goalBoxes, lessonBoxes } from "./canvas-facts";
import { LESSON_BOX_WIDTH } from "./lesson-shape-type";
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
        .map((b) => b.getAttribute("aria-label") ?? b.textContent)
    ).toEqual([
      "Drag Synthetic Lesson",
      "Read a synthetic annotationP2",
      "Write a synthetic genericP2",
    ]);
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

const pointerAt = (
  type: "pointerdown" | "pointermove" | "pointerup",
  target: EventTarget,
  at: { x: number; y: number }
) =>
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: at.x,
      clientY: at.y,
      isPrimary: true,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      pointerId: 1,
      pointerType: "mouse",
    })
  );

const centre = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

const lessonRegion = (title: string) =>
  inTray().getByRole("region", { name: title, exact: true }).element();

async function pickUp(title: string) {
  const grip = inTray()
    .getByRole("button", { name: `Drag ${title}`, exact: true })
    .element();
  const start = centre(grip);
  pointerAt("pointerdown", grip, start);
  pointerAt("pointermove", document, { x: start.x, y: start.y + 10 });
  await nextFrame();
  await nextFrame();
  const moveTo = async (at: { x: number; y: number }) => {
    pointerAt("pointermove", document, { x: at.x, y: (start.y + at.y) / 2 });
    await nextFrame();
    pointerAt("pointermove", document, at);
    await nextFrame();
    await nextFrame();
    return at;
  };
  let last = start;
  return {
    async over(other: string, side: "before" | "after") {
      const target = centre(lessonRegion(other));
      const shift = side === "before" ? -4 : 4;
      last = await moveTo({ x: start.x, y: target.y + shift });
    },
    async to(at: { x: number; y: number }) {
      last = await moveTo(at);
    },
    async drop() {
      pointerAt("pointerup", document, last);
      await nextFrame();
      await nextFrame();
    },
  };
}

const order = (store: PlanningStore, sectionId: string) =>
  store
    .getState()
    .lessons.filter((l) => l.sectionId === sectionId)
    .map((l) => l.id);

const trayHeadings = () =>
  inTray()
    .getByRole("heading")
    .elements()
    .map((h) => h.textContent);

function openWithDatabase(
  answer: (write: SectionWrite) => SectionWriteAnswer = () => ({ ok: true })
) {
  const writes: SectionWrite[] = [];
  const refusals: string[] = [];
  const database = createInMemoryPlanningStore(trayLessonSeed, {
    newId: nextId,
  });
  const make = (write: SectionWrite) => {
    if (write.type === "reorder-lessons")
      database.reorderLessons(write.sectionId, write.lessonIds);
    if (write.type === "move-lesson-to-section")
      database.moveLessonToSection(
        write.lessonId,
        write.targetSectionId,
        write.beforeLessonId
      );
  };
  const store = createDatabasePlanningStore({
    seed: trayLessonSeed,
    newId: nextId,
    database: {
      write: () => Promise.resolve({ ok: true }),
      writeDependency: () => Promise.resolve({ ok: true }),
      writeSection: (write) => {
        writes.push(write);
        const answered = answer(write);
        if (answered.ok) make(write);
        return Promise.resolve(answered);
      },
    },
    onRefused: (message) => refusals.push(message),
    onLoopRefused: () => {},
    onFailed: () => {},
    revalidate: () => store.adoptDatabase(database.getState()),
  });
  return { store, writes, refusals };
}

const onCanvas = () => {
  const tray = inTray().element().getBoundingClientRect();
  return { x: tray.left / 2, y: tray.top + tray.height / 2 };
};

const openTrayOn = async (store: PlanningStore) => {
  await openDiagramOn(store);
  current().unplace(goalBoxes(editor).map((box) => box.id));
  await nextFrame();
  showTray();
};

describe("dragging a Lesson by its grip in the tray", () => {
  it("reorders its Section at once, in the tray, and saves the new order", async () => {
    const { store, writes } = openWithDatabase();
    await openTrayOn(store);

    const drag = await pickUp("Second Lesson");
    await drag.over("Synthetic Lesson", "before");
    await expect
      .element(inTray().getByRole("separator", { name: "Drop here" }))
      .toBeInTheDocument();
    await drag.drop();

    expect(order(store, "section-1")).toEqual(["lesson-2", "lesson-1"]);
    expect(trayHeadings().slice(3, 5)).toEqual([
      "Second Lesson",
      "Synthetic Lesson",
    ]);
    await store.settled();
    expect(writes).toEqual([
      {
        type: "reorder-lessons",
        sectionId: "section-1",
        lessonIds: ["lesson-2", "lesson-1"],
      },
    ]);
  });

  it("moves the drop line as the Lesson moves over one row", async () => {
    await openWithEverythingUnplaced();
    const lineIsBefore = () =>
      inTray()
        .getByRole("separator", { name: "Drop here" })
        .element()
        .nextElementSibling?.getAttribute("aria-label");

    const drag = await pickUp("Second Lesson");
    await drag.over("Synthetic Lesson", "before");
    expect(lineIsBefore()).toBe("Synthetic Lesson");
    await drag.over("Synthetic Lesson", "after");
    expect(lineIsBefore()).toBe("Second Lesson");
    await userEvent.keyboard("{Escape}");
    await drag.drop();
  });

  it("puts the order back and says why when the database refuses it", async () => {
    const { store, refusals } = openWithDatabase(() => ({
      ok: false,
      refused: "Changed elsewhere",
    }));
    await openTrayOn(store);

    const drag = await pickUp("Synthetic Lesson");
    await drag.over("Second Lesson", "after");
    await drag.drop();
    await store.settled();

    expect(refusals).toEqual(["Changed elsewhere"]);
    expect(order(store, "section-1")).toEqual(["lesson-1", "lesson-2"]);
  });

  it("lists every Lesson while dragging, placed ones included, and hides them again after", async () => {
    await openWithEverythingUnplaced();
    current().placeLesson("lesson-3", { x: 2000, y: 2000 });
    await nextFrame();
    await expect
      .element(inTray().getByRole("heading", { name: "Third Lesson" }))
      .not.toBeInTheDocument();

    const drag = await pickUp("Second Lesson");

    const third = inTray().getByRole("region", { name: "Third Lesson" });
    await expect.element(third.getByText("Placed")).toBeInTheDocument();
    await drag.drop();
    await expect
      .element(inTray().getByRole("heading", { name: "Third Lesson" }))
      .not.toBeInTheDocument();
  });

  it("sends nothing for a drop where the Lesson already is, or Escape", async () => {
    const { store, writes } = openWithDatabase();
    await openTrayOn(store);

    let drag = await pickUp("Second Lesson");
    await drag.over("Second Lesson", "before");
    await drag.drop();
    drag = await pickUp("Synthetic Lesson");
    await drag.over("Second Lesson", "after");
    await userEvent.keyboard("{Escape}");
    await drag.drop();

    await store.settled();
    expect(writes).toEqual([]);
    expect(order(store, "section-1")).toEqual(["lesson-1", "lesson-2"]);
    expect(order(store, "section-2")).toEqual(["lesson-3"]);
  });

  it("moves a Lesson into another Section at its start, its goals with it, and saves it there", async () => {
    const { store, writes } = openWithDatabase();
    await openTrayOn(store);

    const drag = await pickUp("Third Lesson");
    await drag.over("Synthetic Lesson", "before");
    await expect
      .element(inTray().getByRole("separator", { name: "Drop here" }))
      .toBeInTheDocument();
    await drag.drop();

    expect(order(store, "section-1")).toEqual([
      "lesson-3",
      "lesson-1",
      "lesson-2",
    ]);
    expect(order(store, "section-2")).toEqual([]);
    expect(store.getState().goals.find((g) => g.id === "c")?.sectionId).toBe(
      "section-1"
    );
    expect(trayHeadings().slice(3, 6)).toEqual([
      "Third Lesson",
      "Synthetic Lesson",
      "Second Lesson",
    ]);
    await store.settled();
    expect(writes).toEqual([
      {
        type: "move-lesson-to-section",
        lessonId: "lesson-3",
        targetSectionId: "section-1",
        beforeLessonId: "lesson-1",
      },
    ]);
  });

  it("moves a Lesson into another Section at its end, or between two Lessons", async () => {
    const { store } = openWithDatabase();
    await openTrayOn(store);

    let drag = await pickUp("Synthetic Lesson");
    await drag.over("Third Lesson", "after");
    await drag.drop();
    expect(order(store, "section-1")).toEqual(["lesson-2"]);
    expect(order(store, "section-2")).toEqual(["lesson-3", "lesson-1"]);
    await store.settled();
    await nextFrame();

    drag = await pickUp("Second Lesson");
    await drag.over("Synthetic Lesson", "before");
    await drag.drop();
    expect(order(store, "section-1")).toEqual([]);
    expect(order(store, "section-2")).toEqual([
      "lesson-3",
      "lesson-2",
      "lesson-1",
    ]);
  });

  it("puts a refused move back in its old Section and place, and says why", async () => {
    const { store, refusals } = openWithDatabase(() => ({
      ok: false,
      refused: "Changed elsewhere",
    }));
    await openTrayOn(store);

    const drag = await pickUp("Third Lesson");
    await drag.over("Synthetic Lesson", "before");
    await drag.drop();
    await store.settled();

    expect(refusals).toEqual(["Changed elsewhere"]);
    expect(order(store, "section-1")).toEqual(["lesson-1", "lesson-2"]);
    expect(order(store, "section-2")).toEqual(["lesson-3"]);
  });

  it("places an unplaced Lesson dropped on the canvas, with its unplaced goals, where the tray's drag places it", async () => {
    const store = await openWithEverythingUnplaced();
    const at = onCanvas();

    const drag = await pickUp("Synthetic Lesson");
    await drag.to(at);
    await drag.drop();

    const box = lessonBoxOf("lesson-1");
    if (!box) throw new Error("no Lesson box");
    const point = editor.screenToPage(at);
    expect(box.x).toBeCloseTo(point.x - LESSON_BOX_WIDTH / 2);
    expect(box.y).toBeCloseTo(point.y - 24);
    expect(
      goalBoxes(editor)
        .map((g) => g.props.goalId)
        .sort()
    ).toEqual(["a", "b"]);
    expect(order(store, "section-1")).toEqual(["lesson-1", "lesson-2"]);
  });

  it("does nothing when a placed Lesson is dropped on the canvas", async () => {
    await openWithEverythingUnplaced();
    current().placeLesson("lesson-1", { x: 2000, y: 2000 });
    await nextFrame();
    current().unplace([boxOf("a").id]);
    await nextFrame();

    const drag = await pickUp("Synthetic Lesson");
    await drag.to(onCanvas());
    await drag.drop();

    const boxes = lessonBoxes(editor).filter(
      (b) => b.props.lessonId === "lesson-1"
    );
    expect(boxes.map((b) => ({ x: b.x, y: b.y }))).toEqual([
      { x: 2000, y: 2000 },
    ]);
    expect(goalBoxes(editor).map((g) => g.props.goalId)).toEqual(["b"]);
  });
});
