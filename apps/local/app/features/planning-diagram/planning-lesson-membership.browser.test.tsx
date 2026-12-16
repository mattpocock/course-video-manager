import { describe, expect, it } from "vitest";
import { createShapeId } from "tldraw";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
} from "@/packages/planning-diagram/store";
import { LESSON_SHAPE_TYPE } from "./lesson-shape-type";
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

const membershipSeed: PlanningSeed = {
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
  const store = createInMemoryPlanningStore(membershipSeed, { newId: nextId });
  await openDiagramOn(store);
  return store;
};

const placeLessonBoxAwayFromGoals = (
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

const lessonOf = (store: Store, goalId: string) =>
  store.getState().goals.find((g) => g.id === goalId)?.lessonId;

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

describe("dropping a goal box", () => {
  it("into a Lesson box puts the goal in that Lesson, coloured by its Section, its box a child of the Lesson's", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-2", { x: 3000, y: 0 });

    await dropGoalCentredOn("c", { x: 3200, y: 150 });

    expect(store.getState().goals.find((g) => g.id === "c")).toMatchObject({
      lessonId: "lesson-2",
      sectionId: "section-2",
    });
    expect(boxOf("c").props.sectionId).toBe("section-2");
    expect(boxOf("c").parentId).toBe(lesson);
    const dropped = centreOf(boxOf("c").id);
    expect(dropped.x).toBeCloseTo(3200, 0);
    expect(dropped.y).toBeCloseTo(150, 0);
  });

  it("outside every Lesson box takes the goal out of its Lesson", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-1", { x: 3000, y: 0 });
    await dropGoalCentredOn("a", centreOf(lesson));
    expect(lessonOf(store, "a")).toBe("lesson-1");

    await dropGoalCentredOn("a", { x: 3000, y: 900 });

    expect(store.getState().goals.find((g) => g.id === "a")).toMatchObject({
      lessonId: null,
      sectionId: null,
    });
    expect(boxOf("a").parentId).toBe(editor.getCurrentPageId());
    const left = centreOf(boxOf("a").id);
    expect(left.x).toBeCloseTo(3000, 0);
    expect(left.y).toBeCloseTo(900, 0);
  });

  it("keeps the dropped position: no snapping", async () => {
    await open();
    placeLessonBoxAwayFromGoals("lesson-2", { x: 3000, y: 0 });
    const before = editor.getShapePageBounds(boxOf("c").id);
    if (!before) throw new Error("no bounds");
    const target = { x: 3111, y: 77 };

    await dropGoalCentredOn("c", target);

    const after = centreOf(boxOf("c").id);
    expect(after.x).toBeCloseTo(target.x, 0);
    expect(after.y).toBeCloseTo(target.y, 0);
  });

  it("across two Lesson boxes keeps the goal's old Lesson", async () => {
    const store = await open();
    placeLessonBoxAwayFromGoals("lesson-2", { x: 3000, y: 0 });
    placeLessonBoxAwayFromGoals("lesson-3", { x: 3400, y: 0 });

    await dropGoalCentredOn("a", { x: 3480, y: 150 });

    expect(lessonOf(store, "a")).toBe("lesson-1");
  });

  it("writes nothing when its Lesson doesn't change", async () => {
    const store = await open();
    let heard = 0;
    store.subscribe(() => heard++);

    await dropGoalCentredOn("c", { x: 3000, y: 900 });

    expect(heard).toBe(0);
  });
});

describe("undoing a drop", () => {
  it("puts the box back in its old Lesson, and redo puts it in the new one", async () => {
    const store = await open();
    placeLessonBoxAwayFromGoals("lesson-2", { x: 3000, y: 0 });
    const before = centreOf(boxOf("a").id);
    await dropGoalCentredOn("a", { x: 3200, y: 150 });
    expect(lessonOf(store, "a")).toBe("lesson-2");

    runtime?.replay(() => editor.undo());
    await nextFrame();
    await nextFrame();

    expect(centreOf(boxOf("a").id)).toMatchObject(before);
    expect(lessonOf(store, "a")).toBe("lesson-1");
    expect(boxOf("a").props.sectionId).toBe("section-1");

    runtime?.replay(() => editor.redo());
    await nextFrame();
    await nextFrame();

    expect(lessonOf(store, "a")).toBe("lesson-2");
    expect(boxOf("a").props.sectionId).toBe("section-2");
  });

  it("puts a goal dropped out of every box back in its Lesson", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-1", { x: 3000, y: 0 });
    await dropGoalCentredOn("a", centreOf(lesson));
    await dropGoalCentredOn("a", { x: 3000, y: 900 });
    expect(lessonOf(store, "a")).toBeNull();

    runtime?.replay(() => editor.undo());
    await nextFrame();
    await nextFrame();

    expect(lessonOf(store, "a")).toBe("lesson-1");
  });
});

describe("undoing a goal Delete", () => {
  it("brings the goal back in its Lesson", async () => {
    const store = await open();
    const shapeId = boxOf("a").id;
    const request = runtime?.deletionRequest([shapeId], "delete");
    if (!request) throw new Error("no runtime");
    runtime?.approveDeletion(request);
    editor.markHistoryStoppingPoint("delete");
    editor.deleteShapes([shapeId]);
    await nextFrame();
    expect(lessonOf(store, "a")).toBeUndefined();

    runtime?.replay(() => editor.undo());
    await nextFrame();

    expect(lessonOf(store, "a")).toBe("lesson-1");
  });
});

describe("a new goal box", () => {
  it("joins the Lesson whose box holds its centre", async () => {
    const store = await open();
    const centre = editor.getViewportPageBounds().center;
    placeLessonBoxAwayFromGoals("lesson-2", {
      x: centre.x - 400,
      y: centre.y - 300,
      w: 800,
      h: 600,
    });

    runtime?.createGoal();
    await nextFrame();
    await nextFrame();

    const created = store.getState().goals.at(-1);
    expect(created).toMatchObject({
      title: "New learning goal",
      lessonId: "lesson-2",
      sectionId: "section-2",
    });
  });
});

describe("dragging a Lesson box", () => {
  it("carries its goals by the same offset, as one undoable gesture", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-1", {
      x: 3000,
      y: 0,
      w: 900,
      h: 600,
    });
    await dropGoalCentredOn("a", { x: 3200, y: 150 });
    await dropGoalCentredOn("b", { x: 3600, y: 400 });
    const a = centreOf(boxOf("a").id);
    const b = centreOf(boxOf("b").id);
    const c = centreOf(boxOf("c").id);

    const grab = { x: 3050, y: 550 };
    await drag(grab, { x: grab.x + 500, y: grab.y + 1000 });

    expect(centreOf(boxOf("a").id)).toMatchObject({
      x: a.x + 500,
      y: a.y + 1000,
    });
    expect(centreOf(boxOf("b").id)).toMatchObject({
      x: b.x + 500,
      y: b.y + 1000,
    });
    expect(centreOf(boxOf("c").id)).toMatchObject(c);
    expect(lessonOf(store, "a")).toBe("lesson-1");
    expect(lessonOf(store, "b")).toBe("lesson-1");

    runtime?.replay(() => editor.undo());
    await nextFrame();

    expect(centreOf(lesson)).toMatchObject({ x: 3450, y: 300 });
    expect(centreOf(boxOf("a").id)).toMatchObject(a);
    expect(centreOf(boxOf("b").id)).toMatchObject(b);
    expect(lessonOf(store, "a")).toBe("lesson-1");
  });

  it("moves none of its goals when resized from its top-left corner", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-1", {
      x: 3000,
      y: 0,
      w: 900,
      h: 600,
    });
    await dropGoalCentredOn("a", { x: 3200, y: 150 });
    const a = centreOf(boxOf("a").id);

    editor.updateShape({
      id: lesson,
      type: LESSON_SHAPE_TYPE,
      x: 2900,
      y: -100,
      props: { w: 1000, h: 700 },
    });
    await nextFrame();
    await nextFrame();

    expect(centreOf(boxOf("a").id)).toMatchObject(a);
    expect(lessonOf(store, "a")).toBe("lesson-1");
  });

  it("leaves the Lesson of a goal it ends up covering unchanged", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-2", {
      x: 3000,
      y: 0,
      w: 600,
      h: 400,
    });
    const c = centreOf(boxOf("c").id);

    const grab = { x: 3020, y: 20 };
    await drag(grab, {
      x: grab.x + (c.x - 3300),
      y: grab.y + (c.y - 200),
    });

    expect(editor.getShapePageBounds(lesson)?.containsPoint(c)).toBe(true);
    expect(centreOf(boxOf("c").id)).toMatchObject(c);
    expect(lessonOf(store, "c")).toBeNull();
  });
});

describe("removing a Lesson box", () => {
  it("asks about none of its goals, and leaves them on the page where they were", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-1", {
      x: 3000,
      y: 0,
      w: 900,
      h: 600,
    });
    await nextFrame();
    await nextFrame();
    expect(boxOf("a").parentId).toBe(lesson);
    const a = centreOf(boxOf("a").id);

    const request = runtime?.deletionRequest([lesson], "delete");
    expect(request?.goals).toEqual([]);
    editor.markHistoryStoppingPoint("delete");
    editor.deleteShapes([lesson]);
    await nextFrame();

    expect(boxOf("a").parentId).toBe(editor.getCurrentPageId());
    expect(centreOf(boxOf("a").id)).toMatchObject(a);
    expect(lessonOf(store, "a")).toBe("lesson-1");

    runtime?.replay(() => editor.undo());
    await nextFrame();

    expect(boxOf("a").parentId).toBe(lesson);
    expect(centreOf(boxOf("a").id)).toMatchObject(a);
  });
});
