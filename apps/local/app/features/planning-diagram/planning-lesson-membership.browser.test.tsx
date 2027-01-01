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
  lessonVideos,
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

const expectAt = (
  shapeId: Parameters<typeof centreOf>[0],
  at: { x: number; y: number }
) => {
  const centre = centreOf(shapeId);
  expect(centre.x).toBeCloseTo(at.x, 6);
  expect(centre.y).toBeCloseTo(at.y, 6);
};

const settled = async () => {
  for (let i = 0; i < 4; i++) await nextFrame();
};

const smallBoxHoldingA = async (y: number) => {
  const store = await open();
  const lesson = placeLessonBoxAwayFromGoals("lesson-2", {
    x: 3000,
    y: 0,
    w: 260,
    h: 240,
  });
  await settled();
  await dropGoalCentredOn("a", { x: 3130, y });
  await settled();
  expect(lessonOf(store, "a")).toBe("lesson-2");
  return { store, lesson };
};

const goalOfNoLessonInTwoBoxes = async () => {
  const store = await open();
  const second = placeLessonBoxAwayFromGoals("lesson-2", {
    x: 3000,
    y: 0,
    w: 600,
    h: 400,
  });
  const third = placeLessonBoxAwayFromGoals("lesson-3", {
    x: 3300,
    y: 0,
    w: 600,
    h: 400,
  });
  await settled();
  await dropGoalCentredOn("c", { x: 3450, y: 300 });
  expect(lessonOf(store, "c")).toBeNull();
  return { store, second, third };
};

describe("dropping a goal box", () => {
  it("into a Lesson box puts the goal in that Lesson, coloured by its Section, its box still on the page", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-2", { x: 3000, y: 0 });

    await dropGoalCentredOn("c", { x: 3200, y: 150 });

    expect(store.getState().goals.find((g) => g.id === "c")).toMatchObject({
      lessonId: "lesson-2",
      sectionId: "section-2",
    });
    expect(boxOf("c").props.sectionId).toBe("section-2");
    expect(boxOf("c").parentId).toBe(editor.getCurrentPageId());
    expect(
      editor.getShapePageBounds(lesson)?.containsPoint(centreOf(boxOf("c").id))
    ).toBe(true);
    const dropped = centreOf(boxOf("c").id);
    expect(dropped.x).toBeCloseTo(3200, 0);
    expect(dropped.y).toBeCloseTo(150, 0);
  });

  it("outside every Lesson box takes the goal out of its Lesson", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-1", {
      x: 3000,
      y: 0,
      w: 600,
      h: 400,
    });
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
    const lesson = placeLessonBoxAwayFromGoals("lesson-1", {
      x: 3000,
      y: 0,
      w: 600,
      h: 400,
    });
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
  it("moves only the box: the goals it leaves behind stay put and leave its Lesson, as one undoable gesture", async () => {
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

    const grab = { x: 3050, y: 550 };
    await drag(grab, { x: grab.x + 500, y: grab.y + 1000 });

    expect(centreOf(lesson)).toMatchObject({ x: 3950, y: 1300 });
    expectAt(boxOf("a").id, a);
    expectAt(boxOf("b").id, b);
    expect(lessonOf(store, "a")).toBeNull();
    expect(lessonOf(store, "b")).toBeNull();

    runtime?.replay(() => editor.undo());
    await settled();

    expect(centreOf(lesson)).toMatchObject({ x: 3450, y: 300 });
    expectAt(boxOf("a").id, a);
    expectAt(boxOf("b").id, b);
    expect(lessonOf(store, "a")).toBe("lesson-1");
    expect(lessonOf(store, "b")).toBe("lesson-1");
  });

  it("keeps the goals it still covers in its Lesson, where they were", async () => {
    const store = await open();
    placeLessonBoxAwayFromGoals("lesson-1", {
      x: 3000,
      y: 0,
      w: 900,
      h: 600,
    });
    await dropGoalCentredOn("a", { x: 3600, y: 400 });
    const a = centreOf(boxOf("a").id);

    const grab = { x: 3050, y: 550 };
    await drag(grab, { x: grab.x + 100, y: grab.y + 50 });

    expectAt(boxOf("a").id, a);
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

  it("takes a goal it ends up covering into its Lesson", async () => {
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
    expectAt(boxOf("c").id, c);
    expect(store.getState().goals.find((g) => g.id === "c")).toMatchObject({
      lessonId: "lesson-2",
      sectionId: "section-2",
    });
    expect(boxOf("c").parentId).toBe(editor.getCurrentPageId());
  });

  it("off a goal it shared with another box puts the goal in the box left holding it", async () => {
    const { store, third } = await goalOfNoLessonInTwoBoxes();

    await drag({ x: 3850, y: 350 }, { x: 4850, y: 1350 });

    expect(editor.getShapePageBounds(third)?.x).toBeGreaterThan(3600);
    expect(lessonOf(store, "c")).toBe("lesson-2");
  });
});

describe("resizing a Lesson box", () => {
  it("takes a goal it grows over into its Lesson", async () => {
    const store = await open();
    const c = centreOf(boxOf("c").id);
    const lesson = placeLessonBoxAwayFromGoals("lesson-2", {
      x: c.x + 200,
      y: c.y - 100,
      w: 400,
      h: 300,
    });
    await settled();
    expect(lessonOf(store, "c")).toBeNull();

    editor.updateShape({
      id: lesson,
      type: LESSON_SHAPE_TYPE,
      x: c.x - 200,
      props: { w: 800 },
    });
    await settled();

    expect(lessonOf(store, "c")).toBe("lesson-2");
    expectAt(boxOf("c").id, c);
  });

  it("takes a goal it shrinks off out of its Lesson, leaving it where it was", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-1", {
      x: 3000,
      y: 0,
      w: 900,
      h: 600,
    });
    await dropGoalCentredOn("a", { x: 3700, y: 450 });
    const a = centreOf(boxOf("a").id);

    editor.updateShape({
      id: lesson,
      type: LESSON_SHAPE_TYPE,
      props: { w: 500, h: 300 },
    });
    await settled();

    expect(lessonOf(store, "a")).toBeNull();
    expect(boxOf("a").parentId).toBe(editor.getCurrentPageId());
    expectAt(boxOf("a").id, a);
  });

  it("never grows to fit a goal dropped at its edge", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-1", {
      x: 3000,
      y: 0,
      w: 600,
      h: 400,
    });
    await settled();

    await dropGoalCentredOn("a", { x: 3580, y: 380 });
    await settled();

    expect(lessonOf(store, "a")).toBe("lesson-1");
    const bounds = editor.getShapePageBounds(lesson);
    expect(bounds?.w).toBe(600);
    expect(bounds?.h).toBe(400);
  });

  it("never grows when a goal joins its Lesson from outside the canvas and the box is full", async () => {
    const { store, lesson } = await smallBoxHoldingA(150);

    store.setGoalLesson("c", "lesson-2");
    await settled();

    const bounds = editor.getShapePageBounds(lesson);
    expect([bounds?.w, bounds?.h]).toEqual([260, 240]);
    expect(bounds?.containsPoint(centreOf(boxOf("c").id))).toBe(true);
    expect(lessonOf(store, "c")).toBe("lesson-2");
  });

  it("never grows when a goal box at its bottom edge gets taller and its centre leaves the box", async () => {
    const { store, lesson } = await smallBoxHoldingA(225);

    const before = boxOf("a").props.h;
    store.renameGoal("a", "Read a synthetic annotation ".repeat(6));
    await settled();
    expect(boxOf("a").props.h).toBeGreaterThan(before + 40);

    const bounds = editor.getShapePageBounds(lesson);
    expect([bounds?.w, bounds?.h]).toEqual([260, 240]);
    expect(lessonOf(store, "a")).toBe("lesson-2");
  });

  it("never grows for its Videos, so it takes no goal below it", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-1", {
      x: 3000,
      y: 0,
      w: 600,
      h: 400,
    });
    await dropGoalCentredOn("c", { x: 3300, y: 440 });
    expect(lessonOf(store, "c")).toBeNull();

    editor.centerOnPoint(centreOf(lesson));
    for (let i = 0; i < 40; i++)
      lessonVideos.add("lesson-1", { id: `v${i}`, title: `Video ${i}` });
    await settled();

    const bounds = editor.getShapePageBounds(lesson);
    expect(bounds?.h).toBe(400);
    expect(lessonOf(store, "c")).toBeNull();
  });
});

describe("a new Lesson box", () => {
  it("keeps its size while it draws its Lesson's goals in", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-1", {
      x: 3000,
      y: 0,
      w: 260,
      h: 240,
    });
    await settled();

    const bounds = editor.getShapePageBounds(lesson);
    expect([bounds?.w, bounds?.h]).toEqual([260, 240]);
    expect(bounds?.containsPoint(centreOf(boxOf("b").id))).toBe(true);
    expect(lessonOf(store, "b")).toBe("lesson-1");
  });

  it("added over a goal takes the goal into its new Lesson", async () => {
    const store = await open();
    const c = centreOf(boxOf("c").id);

    runtime?.addLessonAt("section-2", { x: c.x - 60, y: c.y - 60 });
    await settled();

    const added = store.getState().lessons.at(-1);
    expect(added?.title).toBe("New lesson");
    expect(lessonOf(store, "c")).toBe(added?.id);
    expectAt(boxOf("c").id, c);
  });
});

describe("removing a Lesson box", () => {
  it("from the diagram asks about none of its goals, and leaves them where they were, in no Lesson, until undone", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-1", {
      x: 3000,
      y: 0,
      w: 900,
      h: 600,
    });
    await nextFrame();
    await nextFrame();
    const a = centreOf(boxOf("a").id);
    expect(editor.getShapePageBounds(lesson)?.containsPoint(a)).toBe(true);

    const request = runtime?.deletionRequest([lesson], "delete");
    expect(request?.goals).toEqual([]);
    runtime?.removeFromDiagram([lesson]);
    await settled();

    expect(editor.getShape(lesson)).toBeUndefined();
    expect(boxOf("a").parentId).toBe(editor.getCurrentPageId());
    expect(centreOf(boxOf("a").id)).toMatchObject(a);
    expect(lessonOf(store, "a")).toBeNull();
    expect(lessonOf(store, "b")).toBeNull();

    runtime?.replay(() => editor.undo());
    await settled();

    expect(editor.getShape(lesson)).toBeDefined();
    expect(boxOf("a").parentId).toBe(editor.getCurrentPageId());
    expect(centreOf(boxOf("a").id)).toMatchObject(a);
    expect(lessonOf(store, "a")).toBe("lesson-1");
  });

  it("with the eraser asks first, and erases nothing", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-1", {
      x: 3000,
      y: 0,
      w: 900,
      h: 600,
    });
    await settled();
    const edge = { x: 3002, y: 300 };

    editor.centerOnPoint(edge);
    editor.setCurrentTool("eraser");
    pointer("pointer_down", edge);
    pointer("pointer_move", { x: edge.x + 1, y: edge.y + 1 });
    pointer("pointer_up", { x: edge.x + 1, y: edge.y + 1 });
    await settled();
    editor.setCurrentTool("select");

    expect(editor.getShape(lesson)).toBeDefined();
    expect(
      runtime?.lessonDeletion.request.get()?.lessons.map((l) => l.lessonId)
    ).toEqual(["lesson-1"]);
    expect(lessonOf(store, "a")).toBe("lesson-1");
  });

  it("puts a goal it shared with another box in the box left holding it", async () => {
    const { store, third } = await goalOfNoLessonInTwoBoxes();

    editor.deleteShapes([third]);
    await settled();

    expect(lessonOf(store, "c")).toBe("lesson-2");
  });
});

describe("alt-dragging a Lesson box", () => {
  it("duplicates and selects only the Lesson box, not the goals inside it", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-1", {
      x: 3000,
      y: 0,
      w: 900,
      h: 600,
    });
    await settled();
    const goalsBefore = store.getState().goals.length;
    const a = centreOf(boxOf("a").id);
    expect(editor.getShapePageBounds(lesson)?.containsPoint(a)).toBe(true);

    editor.setCurrentTool("select");
    editor.selectNone();
    editor.cancelDoubleClick();
    const grab = { x: 3050, y: 580 };
    editor.centerOnPoint(grab);
    pointer("pointer_down", grab, { altKey: true });
    pointer(
      "pointer_move",
      { x: grab.x + 10, y: grab.y + 10 },
      { altKey: true }
    );
    pointer("pointer_move", { x: grab.x + 2000, y: grab.y }, { altKey: true });
    pointer("pointer_up", { x: grab.x + 2000, y: grab.y }, { altKey: true });
    await settled();

    const lessonBoxes = editor
      .getCurrentPageShapes()
      .filter((s) => s.type === LESSON_SHAPE_TYPE);
    const copy = lessonBoxes.find((s) => s.id !== lesson);
    expect(lessonBoxes).toHaveLength(2);
    expect(editor.getSelectedShapeIds()).toEqual([copy?.id]);
    expect(store.getState().goals).toHaveLength(goalsBefore);
    expectAt(boxOf("a").id, a);
    expect(lessonOf(store, "a")).toBe("lesson-1");
  });

  it("makes a new Lesson in the same Section with the same title, not a second box of the same Lesson", async () => {
    const store = await open();
    const lesson = placeLessonBoxAwayFromGoals("lesson-1", {
      x: 3000,
      y: 0,
      w: 900,
      h: 600,
    });
    await settled();
    const lessonsBefore = store.getState().lessons;

    editor.setCurrentTool("select");
    editor.selectNone();
    editor.cancelDoubleClick();
    const grab = { x: 3050, y: 580 };
    editor.centerOnPoint(grab);
    pointer("pointer_down", grab, { altKey: true });
    pointer(
      "pointer_move",
      { x: grab.x + 10, y: grab.y + 10 },
      { altKey: true }
    );
    pointer("pointer_move", { x: grab.x + 2000, y: grab.y }, { altKey: true });
    pointer("pointer_up", { x: grab.x + 2000, y: grab.y }, { altKey: true });
    await settled();

    const copy = editor
      .getCurrentPageShapes()
      .find((s) => s.type === LESSON_SHAPE_TYPE && s.id !== lesson);
    if (copy?.type !== LESSON_SHAPE_TYPE) throw new Error("no copied box");
    const copyLessonId = copy.props.lessonId;
    expect(copyLessonId).not.toBe("lesson-1");
    const lessons = store.getState().lessons;
    expect(lessons).toHaveLength(lessonsBefore.length + 1);
    expect(lessons.find((l) => l.id === copyLessonId)).toMatchObject({
      sectionId: "section-1",
      title: "Synthetic Lesson",
    });
    expect(lessons.find((l) => l.id === "lesson-1")).toEqual(
      lessonsBefore.find((l) => l.id === "lesson-1")
    );
    expect(editor.getShapePageBounds(copy.id)?.x).toBeCloseTo(5000, 6);
  });
});
