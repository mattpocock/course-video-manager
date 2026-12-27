import { describe, expect, it } from "vitest";
import { page } from "@vitest/browser/context";
import { createShapeId, type TLShapeId } from "tldraw";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
} from "@/packages/planning-diagram/store";
import { LESSON_SHAPE_TYPE } from "./lesson-shape-type";
import { planningPaletteCommands } from "./planning-palette";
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

const flagSeed: PlanningSeed = {
  ...seed,
  lessons: [
    { id: "lesson-1", sectionId: "section-1", title: "Synthetic Lesson" },
    { id: "lesson-2", sectionId: "section-2", title: "Second Lesson" },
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
      lessonId: null,
      sectionId: null,
      title: "Infer a synthetic return",
      priority: 2,
    },
  ],
  dependencies: [],
};

type Store = ReturnType<typeof createInMemoryPlanningStore>;

const open = async () => {
  const store = createInMemoryPlanningStore(flagSeed, { newId: nextId });
  await openDiagramOn(store);
  return store;
};

const current = () => {
  if (!runtime) throw new Error("no runtime");
  return runtime;
};

const commands = () =>
  planningPaletteCommands(current(), createTrayFolding("flags-course"));

const placeLessonBox = (
  lessonId: string,
  at: { x: number; y: number; w?: number; h?: number }
) => {
  const id = createShapeId();
  editor.run(
    () =>
      editor.createShape({
        id,
        type: LESSON_SHAPE_TYPE,
        x: at.x,
        y: at.y,
        props: {
          lessonId,
          seenTitle: lessonId,
          sectionId: "",
          w: at.w ?? 560,
          h: at.h ?? 320,
        },
      }),
    { history: "ignore" }
  );
  return id;
};

const moveLessonBox = async (id: TLShapeId, to: { x: number; y: number }) => {
  editor.updateShape({ id, type: LESSON_SHAPE_TYPE, x: to.x, y: to.y });
  await nextFrame();
  await nextFrame();
};

const drag = async (
  from: { x: number; y: number },
  to: { x: number; y: number }
) => {
  editor.setCurrentTool("select");
  editor.selectNone();
  editor.cancelDoubleClick();
  editor.centerOnPoint(from);
  pointer("pointer_down", from);
  pointer("pointer_move", { x: from.x + 10, y: from.y + 10 });
  pointer("pointer_move", to);
  pointer("pointer_up", to);
  await nextFrame();
  await nextFrame();
};

const dropGoalCentredOn = (goalId: string, centre: { x: number; y: number }) =>
  drag(centreOf(boxOf(goalId).id), centre);

const lessonOf = (store: Store, goalId: string) =>
  store.getState().goals.find((g) => g.id === goalId)?.lessonId;

const box = (title: string) =>
  page.getByRole("group", { name: title, exact: true });

const goalBadge = (goalTitle: string, text: string) =>
  box(goalTitle).getByText(text, { exact: true });

const seeEverything = async () => {
  editor.zoomToFit();
  await nextFrame();
};

describe("a goal whose centre is inside two Lesson boxes", () => {
  it("shows a red badge and keeps its Lesson; the overlapping boxes are outlined in red", async () => {
    const store = await open();
    const second = placeLessonBox("lesson-2", { x: 3000, y: 0 });
    placeLessonBox("lesson-3", { x: 3400, y: 0 });

    await dropGoalCentredOn("a", { x: 3480, y: 150 });

    expect(lessonOf(store, "a")).toBe("lesson-1");
    await seeEverything();
    await expect
      .element(goalBadge("Read a synthetic annotation", "In two Lessons"))
      .toBeVisible();
    await expect
      .element(box("Second Lesson"))
      .toHaveAttribute("aria-invalid", "true");
    await expect
      .element(box("Third Lesson"))
      .toHaveAttribute("aria-invalid", "true");

    await moveLessonBox(second, { x: 1800, y: -2000 });
    await seeEverything();

    await expect
      .element(goalBadge("Read a synthetic annotation", "In two Lessons"))
      .not.toBeInTheDocument();
    await expect
      .element(box("Second Lesson"))
      .toHaveAttribute("aria-invalid", "false");
    await expect
      .element(box("Third Lesson"))
      .toHaveAttribute("aria-invalid", "false");
  });
});

describe("a Lesson box dragged over a goal of no Lesson", () => {
  it("raises no flag: the goal joins that Lesson, inside its box", async () => {
    const store = await open();
    const lessonBox = placeLessonBox("lesson-2", { x: 3000, y: 0 });
    const c = centreOf(boxOf("c").id);

    await moveLessonBox(lessonBox, { x: c.x - 280, y: c.y - 160 });

    expect(lessonOf(store, "c")).toBe("lesson-2");
    expect(boxOf("c").parentId).toBe(editor.getCurrentPageId());
    expect(current().ambiguityFlags.get()).toEqual([]);
    await seeEverything();
    await expect.element(box("Infer a synthetic return")).toBeVisible();
    await expect
      .element(box("Infer a synthetic return").getByText("Over another Lesson"))
      .not.toBeInTheDocument();
  });
});

describe("a goal moved to another Lesson elsewhere, as by 'cvm learning-goal set-lesson'", () => {
  const moveToLesson = (store: Store, goalId: string, lessonId: string) => {
    const { state, deleted } = store.snapshot();
    store.adopt({
      state: {
        ...state,
        goals: state.goals.map((g) =>
          g.id === goalId ? { ...g, lessonId, sectionId: "section-2" } : g
        ),
      },
      deleted,
    });
  };

  it("is drawn inside the new Lesson's box, at its spot in the old one, with no flag and no write", async () => {
    const store = await open();
    const first = placeLessonBox("lesson-1", { x: 3000, y: 0, w: 700 });
    const second = placeLessonBox("lesson-2", { x: 3000, y: 1000 });
    await nextFrame();
    await nextFrame();
    const origin = (lessonBox: typeof first) => {
      const at = editor.getShape(lessonBox);
      return { x: at?.x ?? 0, y: at?.y ?? 0 };
    };
    const spot = {
      x: boxOf("a").x - origin(first).x,
      y: boxOf("a").y - origin(first).y,
    };
    moveToLesson(store, "a", "lesson-2");
    let heard = 0;
    store.subscribe(() => heard++);
    await nextFrame();
    await nextFrame();

    expect(boxOf("a").parentId).toBe(editor.getCurrentPageId());
    expect(boxOf("a")).toMatchObject({
      x: origin(second).x + Math.min(spot.x, 560 - boxOf("a").props.w),
      y: origin(second).y + Math.min(spot.y, 320 - boxOf("a").props.h),
    });
    const into = editor.getShapePageBounds(second);
    expect(into?.containsPoint(centreOf(boxOf("a").id))).toBe(true);
    expect(current().ambiguityFlags.get()).toEqual([]);
    expect(heard).toBe(0);
    expect(
      commands().map((c) => c.id),
      "the old 'Move goals into their Lessons' fix is gone"
    ).not.toContain("move-goals-into-lessons");
  });

  it("from no box at all takes a free spot inside the new Lesson's box", async () => {
    const store = await open();
    const second = placeLessonBox("lesson-2", { x: 3000, y: 0 });

    moveToLesson(store, "c", "lesson-2");
    await nextFrame();
    await nextFrame();

    expect(boxOf("c").parentId).toBe(editor.getCurrentPageId());
    const into = editor.getShapePageBounds(second);
    expect(into?.containsPoint(centreOf(boxOf("c").id))).toBe(true);
    expect(current().ambiguityFlags.get()).toEqual([]);
    await seeEverything();
    await expect
      .element(box("Infer a synthetic return").getByText("Outside its Lesson"))
      .not.toBeInTheDocument();
  });
});
