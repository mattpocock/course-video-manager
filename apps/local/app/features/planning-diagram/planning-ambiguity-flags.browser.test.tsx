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

const goalBadge = (goalId: string, text: string) =>
  page.getByTestId(`goal-flags-${goalId}`).getByText(text);

const outlined = (lessonId: string) =>
  page.getByTestId(`lesson-box-${lessonId}`);

describe("a goal whose centre is inside two Lesson boxes", () => {
  it("shows a red badge and keeps its Lesson; the overlapping boxes are outlined in red", async () => {
    const store = await open();
    const second = placeLessonBox("lesson-2", { x: 3000, y: 0 });
    placeLessonBox("lesson-3", { x: 3400, y: 0 });

    await dropGoalCentredOn("a", { x: 3480, y: 150 });

    expect(lessonOf(store, "a")).toBe("lesson-1");
    await expect.element(goalBadge("a", "In two Lessons")).toBeVisible();
    await expect
      .element(outlined("lesson-2"))
      .toHaveAttribute("data-overlapping", "true");
    await expect
      .element(outlined("lesson-3"))
      .toHaveAttribute("data-overlapping", "true");

    await moveLessonBox(second, { x: 1800, y: -2000 });

    await expect
      .element(goalBadge("a", "In two Lessons"))
      .not.toBeInTheDocument();
    await expect
      .element(outlined("lesson-2"))
      .toHaveAttribute("data-overlapping", "false");
    await expect
      .element(outlined("lesson-3"))
      .toHaveAttribute("data-overlapping", "false");
  });
});

describe("a goal box inside a Lesson box it doesn't belong to", () => {
  it("is flagged when a dragged Lesson box covers it, and cleared when it moves off", async () => {
    const store = await open();
    const box = placeLessonBox("lesson-2", { x: 3000, y: 0 });
    const c = centreOf(boxOf("c").id);

    await moveLessonBox(box, { x: c.x - 280, y: c.y - 160 });

    expect(lessonOf(store, "c")).toBeNull();
    await expect.element(goalBadge("c", "Over another Lesson")).toBeVisible();

    await moveLessonBox(box, { x: 3000, y: 0 });

    await expect
      .element(goalBadge("c", "Over another Lesson"))
      .not.toBeInTheDocument();
  });
});

describe("a placed goal outside its own Lesson's box", () => {
  it("is flagged, and the Ctrl+K fix moves it inside without changing its Lesson", async () => {
    const store = await open();
    expect(commands().map((c) => c.id)).not.toContain(
      "move-goals-into-lessons"
    );
    const box = placeLessonBox("lesson-2", { x: 3000, y: 0 });
    const { state, deleted } = store.snapshot();
    store.adopt({
      state: {
        ...state,
        goals: state.goals.map((g) =>
          g.id === "c"
            ? { ...g, lessonId: "lesson-2", sectionId: "section-2" }
            : g
        ),
      },
      deleted,
    });
    await nextFrame();

    await expect.element(goalBadge("c", "Outside its Lesson")).toBeVisible();
    const fix = commands().find((c) => c.id === "move-goals-into-lessons");
    expect(fix?.label).toBe("Move goals into their Lessons (1)");
    let heard = 0;
    store.subscribe(() => heard++);

    fix?.run();
    await nextFrame();
    await nextFrame();

    const bounds = editor.getShapePageBounds(box);
    expect(bounds?.containsPoint(centreOf(boxOf("c").id))).toBe(true);
    expect(lessonOf(store, "c")).toBe("lesson-2");
    expect(heard).toBe(0);
    await expect
      .element(goalBadge("c", "Outside its Lesson"))
      .not.toBeInTheDocument();
    expect(commands().map((cmd) => cmd.id)).not.toContain(
      "move-goals-into-lessons"
    );
  });

  it("moves every stray goal into its box, clear of the goals already there", async () => {
    await open();
    const box = placeLessonBox("lesson-1", { x: 3000, y: 0 });

    commands()
      .find((c) => c.id === "move-goals-into-lessons")
      ?.run();
    await nextFrame();
    await nextFrame();

    const bounds = editor.getShapePageBounds(box);
    const a = editor.getShapePageBounds(boxOf("a").id);
    const b = editor.getShapePageBounds(boxOf("b").id);
    if (!bounds || !a || !b) throw new Error("no bounds");
    expect(bounds.containsPoint(a.center)).toBe(true);
    expect(bounds.containsPoint(b.center)).toBe(true);
    expect(a.collides(b)).toBe(false);
    expect(current().ambiguityFlags.get()).toEqual([]);
  });

  it("is moved back by one undo", async () => {
    await open();
    placeLessonBox("lesson-1", { x: 3000, y: 0 });
    const before = centreOf(boxOf("a").id);

    commands()
      .find((c) => c.id === "move-goals-into-lessons")
      ?.run();
    await nextFrame();
    expect(centreOf(boxOf("a").id)).not.toMatchObject(before);
    current().replay(() => editor.undo());
    await nextFrame();

    expect(centreOf(boxOf("a").id)).toMatchObject(before);
  });
});
