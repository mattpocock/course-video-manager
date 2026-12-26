import { describe, expect, it } from "vitest";
import { page, userEvent } from "@vitest/browser/context";
import type { TLShape } from "tldraw";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
} from "@/packages/planning-diagram/store";
import { lessonBoxes } from "./canvas-facts";
import { isLessonShape } from "./lesson-shape-type";
import { planningPaletteCommands } from "./planning-palette";
import { loadCanvasDocument, readCanvasDocument } from "./planning-persistence";
import { SECTION_COLOURS } from "./section-colours";
import { createTrayFolding } from "./tray-folding";
import {
  boxOf,
  centreOf,
  editor,
  mountPlanningCanvas,
  nextFrame,
  nextId,
  openDiagramOn,
  pointer,
  runtime,
  seed,
} from "./planning-canvas-harness";

mountPlanningCanvas();

const LONG_TITLE =
  "Reading synthetic annotations, then writing them, then inferring them from a synthetic return";

const lessonSeed: PlanningSeed = {
  ...seed,
  lessons: [
    {
      id: "lesson-of-section-1",
      sectionId: "section-1",
      title: "Synthetic Lesson",
    },
    {
      id: "lesson-of-section-2",
      sectionId: "section-2",
      title: LONG_TITLE,
    },
  ],
};

const openLessons = async () => {
  const store = createInMemoryPlanningStore(lessonSeed, { newId: nextId });
  await openDiagramOn(store);
  return store;
};

const current = () => {
  if (!runtime) throw new Error("no runtime");
  return runtime;
};

const runCommand = (id: string) => {
  const command = planningPaletteCommands(
    current(),
    createTrayFolding("lessons-course")
  ).find((c) => c.id === id);
  if (!command) throw new Error(`no "${id}" command`);
  command.run();
};

const lessonBoxOf = (lessonId: string) => {
  const box = lessonBoxes(editor).find((b) => b.props.lessonId === lessonId);
  if (!box) throw new Error(`no box for ${lessonId}`);
  return box;
};

const lessonTitle = (store: ReturnType<typeof createInMemoryPlanningStore>) =>
  store.getState().lessons.find((l) => l.id === "lesson-of-section-1")?.title;

const lessonsAreBehind = () => {
  const sorted = editor
    .getSortedChildIdsForParent(editor.getCurrentPageId())
    .flatMap((id) => {
      const shape = editor.getShape(id);
      return shape ? [shape] : [];
    });
  const lastLesson = sorted.findLastIndex((s: TLShape) => isLessonShape(s));
  const firstOther = sorted.findIndex((s: TLShape) => !isLessonShape(s));
  return firstOther === -1 || lastLesson < firstOther;
};

describe("placing Lessons", () => {
  it("Add missing Lessons places every Lesson without a box, behind goals and arrows", async () => {
    await openLessons();

    runCommand("add-missing-lessons");
    await nextFrame();

    expect(
      lessonBoxes(editor)
        .map((b) => b.props.lessonId)
        .sort()
    ).toEqual(["lesson-of-section-1", "lesson-of-section-2"]);
    expect(lessonsAreBehind()).toBe(true);
    expect(current().drift.get().unplacedLessons).toEqual([]);
    await expect.element(page.getByText("Synthetic Lesson")).toBeVisible();
  });

  it("is only offered while a Lesson has no box", async () => {
    await openLessons();
    runCommand("add-missing-lessons");

    expect(() => runCommand("add-missing-lessons")).toThrow();
  });

  it("puts a Lesson under its Section's goals, clear of them", async () => {
    await openLessons();

    runCommand("add-missing-lessons");

    const lesson = editor.getShapePageBounds(
      lessonBoxOf("lesson-of-section-1")
    );
    for (const goalId of ["a", "b", "c"]) {
      const goal = editor.getShapePageBounds(boxOf(goalId));
      expect(goal && lesson && goal.collides(lesson)).toBe(false);
    }
  });
});

describe("Lesson boxes stay behind goals and arrows", () => {
  it("keeps a goal on top, and its arrows above, when the goal is moved over a box", async () => {
    await openLessons();
    runCommand("add-missing-lessons");
    const lesson = lessonBoxOf("lesson-of-section-1");
    const target = centreOf(lesson.id);

    const from = centreOf(boxOf("a").id);
    editor.setCurrentTool("select");
    pointer("pointer_down", from);
    pointer("pointer_move", { x: from.x + 10, y: from.y + 10 });
    pointer("pointer_move", target);
    pointer("pointer_up", target);
    await nextFrame();

    expect(editor.getShapeAtPoint(centreOf(boxOf("a").id))?.id).toBe(
      boxOf("a").id
    );
    expect(lessonsAreBehind()).toBe(true);
  });

  it("keeps a goal on top when a box is moved under it", async () => {
    const store = await openLessons();
    store.setGoalLesson("b", null);
    runCommand("add-missing-lessons");
    const lesson = lessonBoxOf("lesson-of-section-1");
    const from = editor.getShapePageBounds(lesson);
    const goal = centreOf(boxOf("b").id);
    if (!from) throw new Error("no bounds");

    editor.setCurrentTool("select");
    const grab = { x: from.minX + 8, y: from.minY + 8 };
    pointer("pointer_down", grab);
    pointer("pointer_move", { x: grab.x + 10, y: grab.y + 10 });
    pointer("pointer_move", { x: goal.x - 20, y: goal.y - 20 });
    pointer("pointer_up", { x: goal.x - 20, y: goal.y - 20 });
    await nextFrame();

    expect(editor.getShapeAtPoint(goal)?.id).toBe(boxOf("b").id);
    expect(lessonsAreBehind()).toBe(true);
  });

  it("keeps boxes behind through Bring to Front and Send to Back", async () => {
    await openLessons();
    runCommand("add-missing-lessons");

    editor.bringToFront([lessonBoxOf("lesson-of-section-1").id]);
    editor.sendToBack([boxOf("a").id]);
    const arrow = editor
      .getCurrentPageShapes()
      .find((shape) => shape.type === "arrow");
    if (arrow) editor.sendToBack([arrow.id]);

    expect(lessonsAreBehind()).toBe(true);
  });
});

describe("a Lesson box", () => {
  it("shows its Lesson's full title, in its Section's colour", async () => {
    await openLessons();
    runCommand("add-missing-lessons");

    const title = page.getByText(LONG_TITLE);
    await expect.element(title).toBeVisible();
    const element = title.element();
    expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth);
    expect(getComputedStyle(element).textOverflow).not.toBe("ellipsis");
    const colour = current().colourOf("section-2");
    if (colour === null) throw new Error("no Section colour");
    const hex = SECTION_COLOURS[colour];
    const rgb = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
    expect(getComputedStyle(element).color).toBe(`rgb(${rgb.join(", ")})`);
  });

  it("is resizable", async () => {
    await openLessons();
    runCommand("add-missing-lessons");
    const box = lessonBoxOf("lesson-of-section-1");

    editor.resizeShape(box.id, { x: 1.5, y: 1.5 });

    expect(lessonBoxOf("lesson-of-section-1").props.w).toBeCloseTo(
      box.props.w * 1.5
    );
  });

  it("keeps its position and size through a reload of the saved document", async () => {
    const store = await openLessons();
    runCommand("add-missing-lessons");
    const box = lessonBoxOf("lesson-of-section-1");
    editor.updateShape({
      id: box.id,
      type: box.type,
      x: 1234,
      y: -567,
      props: { w: 640, h: 360 },
    });
    const saved = structuredClone(readCanvasDocument(editor));

    current().dispose();
    editor.run(
      () => editor.deleteShapes([...editor.getCurrentPageShapeIds()]),
      { history: "ignore" }
    );
    loadCanvasDocument(editor, saved, store.getState());

    expect(lessonBoxOf("lesson-of-section-1")).toMatchObject({
      x: 1234,
      y: -567,
      props: { w: 640, h: 360, lessonId: "lesson-of-section-1" },
    });
  });
});

describe("renaming a Lesson from its box", () => {
  it("Rename in its menu saves the Lesson's title", async () => {
    const store = await openLessons();
    runCommand("add-missing-lessons");

    editor.selectNone();
    await userEvent.click(page.getByText("Synthetic Lesson"), {
      button: "right",
    });
    const rename = page.getByTestId("context-menu.planning-rename-lesson");
    await expect.element(rename).toHaveTextContent(/^Rename$/);
    await rename.click();
    const input = page.getByRole("textbox", { name: "Lesson title" });
    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("A renamed synthetic Lesson{Enter}");

    expect(lessonTitle(store)).toBe("A renamed synthetic Lesson");
    await expect
      .element(page.getByText("A renamed synthetic Lesson"))
      .toBeVisible();
  });

  it("double-click edits the title, and clicking away saves it", async () => {
    const store = await openLessons();
    runCommand("add-missing-lessons");

    await userEvent.dblClick(page.getByText("Synthetic Lesson"));
    const input = page.getByRole("textbox", { name: "Lesson title" });
    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("A clicked-away Lesson");
    await userEvent.click(page.getByText("Read a synthetic annotation"));

    expect(lessonTitle(store)).toBe("A clicked-away Lesson");
  });

  it("Escape cancels the edit", async () => {
    const store = await openLessons();
    runCommand("add-missing-lessons");

    await userEvent.dblClick(page.getByText("Synthetic Lesson"));
    await expect
      .element(page.getByRole("textbox", { name: "Lesson title" }))
      .toHaveFocus();
    await userEvent.keyboard("Not this{Escape}");

    expect(lessonTitle(store)).toBe("Synthetic Lesson");
    await expect.element(page.getByText("Synthetic Lesson")).toBeVisible();
  });

  it("a Lesson renamed elsewhere updates its box", async () => {
    const store = await openLessons();
    runCommand("add-missing-lessons");

    store.renameLesson("lesson-of-section-1", "Renamed by the CLI");
    await nextFrame();

    await expect.element(page.getByText("Renamed by the CLI")).toBeVisible();
    expect(lessonBoxOf("lesson-of-section-1").props.seenTitle).toBe(
      "Renamed by the CLI"
    );
  });
});

describe("a Lesson that was archived", () => {
  const archive = (store: ReturnType<typeof createInMemoryPlanningStore>) => {
    const { state, deleted } = store.snapshot();
    store.adopt({
      state: {
        ...state,
        lessons: state.lessons.filter((l) => l.id !== "lesson-of-section-1"),
      },
      deleted,
    });
  };

  it("shows its box as deleted, and the Ctrl+K fix removes it", async () => {
    const store = await openLessons();
    runCommand("add-missing-lessons");

    archive(store);
    await nextFrame();

    expect(current().drift.get().deletedLessonBoxes).toEqual([
      {
        shapeId: lessonBoxOf("lesson-of-section-1").id,
        lessonId: "lesson-of-section-1",
      },
    ]);
    await expect.element(page.getByText("Lesson deleted")).toBeVisible();
    runCommand("remove-deleted-lessons");

    expect(lessonBoxes(editor).map((b) => b.props.lessonId)).toEqual([
      "lesson-of-section-2",
    ]);
    expect(current().drift.get().deletedLessonBoxes).toEqual([]);
  });

  it("its box's menu offers Remove from Diagram and no Rename", async () => {
    const store = await openLessons();
    runCommand("add-missing-lessons");
    archive(store);
    await nextFrame();

    editor.selectNone();
    await userEvent.click(page.getByText("Synthetic Lesson"), {
      button: "right",
    });
    const remove = page.getByTestId(
      "context-menu.planning-remove-lesson-from-diagram"
    );
    await expect.element(remove).toHaveTextContent(/^Remove from Diagram$/);
    await expect
      .element(page.getByTestId("context-menu.planning-rename-lesson"))
      .not.toBeInTheDocument();
    await remove.click();

    expect(lessonBoxes(editor).map((b) => b.props.lessonId)).toEqual([
      "lesson-of-section-2",
    ]);
  });
});
