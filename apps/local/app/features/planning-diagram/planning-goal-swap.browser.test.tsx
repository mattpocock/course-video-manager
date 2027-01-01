import { describe, expect, it } from "vitest";
import { page, userEvent } from "@vitest/browser/context";
import { createShapeId, type TLArrowShape } from "tldraw";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
} from "@/packages/planning-diagram/store";
import { createDiagramLayoutStore } from "@/packages/planning-diagram/diagram-layout-store";
import {
  createDatabasePlanningStore,
  type DependencyWrite,
  type GoalWrite,
} from "@/packages/planning-diagram/database-store";
import { arrowDependency } from "./canvas-facts";
import { LESSON_SHAPE_TYPE } from "./lesson-shape-type";
import {
  boxOf,
  centreOf,
  editor,
  mountPlanningCanvas,
  nextFrame,
  nextId,
  openDiagramOn,
  runtime,
  seed,
} from "./planning-canvas-harness";

mountPlanningCanvas();

const swapSeed: PlanningSeed = {
  ...seed,
  lessons: [
    { id: "lesson-1", sectionId: "section-1", title: "Synthetic Lesson" },
    { id: "lesson-2", sectionId: "section-2", title: "Second Lesson" },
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
      lessonId: "lesson-2",
      sectionId: "section-2",
      title: "Infer a synthetic return",
      priority: 2,
    },
  ],
  dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
};

const layout = () =>
  createDiagramLayoutStore({
    saved: [],
    database: { write: () => Promise.resolve() },
    onFailed: (error) => {
      throw error;
    },
    delayMs: 0,
  });

const open = async () => {
  const store = createInMemoryPlanningStore(swapSeed, { newId: nextId });
  const diagramLayout = layout();
  await openDiagramOn(store, { diagramLayout });
  runtime?.layOutEverything();
  editor.clearHistory();
  await settled();
  return { store, diagramLayout };
};

const settled = async () => {
  for (let i = 0; i < 4; i++) await nextFrame();
};

const lessonOf = (
  store: ReturnType<typeof createInMemoryPlanningStore>,
  goalId: string
) => store.getState().goals.find((g) => g.id === goalId)?.lessonId;

const arrows = () =>
  editor
    .getCurrentPageShapes()
    .filter((shape): shape is TLArrowShape => shape.type === "arrow");

const onlyArrow = () => {
  const [arrow, ...rest] = arrows();
  if (!arrow || rest.length > 0) throw new Error("expected one arrow");
  return arrow;
};

const expectCentredOn = (goalId: string, at: { x: number; y: number }) => {
  const centre = centreOf(boxOf(goalId).id);
  expect(centre.x).toBeCloseTo(at.x, 6);
  expect(centre.y).toBeCloseTo(at.y, 6);
};

const rightClickSwap = async (...goalIds: string[]) => {
  editor.select(...goalIds.map((goalId) => boxOf(goalId).id));
  await userEvent.click(page.getByText("Read a synthetic annotation"), {
    button: "right",
  });
};

const swapItem = () => page.getByTestId("context-menu.planning-swap-goals");

const lessonBoxAround = (lessonId: string, goalId: string) => {
  const centre = centreOf(boxOf(goalId).id);
  editor.run(
    () =>
      editor.createShape({
        id: createShapeId(),
        type: LESSON_SHAPE_TYPE,
        x: centre.x - 200,
        y: centre.y - 100,
        props: { lessonId, seenTitle: lessonId, sectionId: "", w: 400, h: 400 },
      }),
    { history: "ignore" }
  );
};

describe("swapping two Learning Goals on the canvas", () => {
  it("trades their places; the arrows stay put and the goals trade places in them", async () => {
    const { store } = await open();
    const a = centreOf(boxOf("a").id);
    const b = centreOf(boxOf("b").id);
    const c = centreOf(boxOf("c").id);
    const arrowBefore = editor.getShapePageBounds(onlyArrow().id);

    await rightClickSwap("a", "c");
    await swapItem().click();
    await settled();

    expectCentredOn("a", c);
    expectCentredOn("c", a);
    expectCentredOn("b", b);
    expect(store.getState().dependencies).toEqual([
      { prerequisiteId: "c", dependentId: "b" },
    ]);
    expect(lessonOf(store, "a")).toBe("lesson-2");
    expect(lessonOf(store, "c")).toBe("lesson-1");
    const arrow = onlyArrow();
    expect(arrowDependency(editor, arrow.id)).toEqual({
      prerequisiteId: "c",
      dependentId: "b",
    });
    const arrowAfter = editor.getShapePageBounds(arrow.id);
    expect(arrowAfter?.x).toBeCloseTo(arrowBefore?.x ?? NaN, 0);
    expect(arrowAfter?.y).toBeCloseTo(arrowBefore?.y ?? NaN, 0);
  });

  it("sends the database one swap, and nothing else, there and back", async () => {
    const writes: (GoalWrite | DependencyWrite)[] = [];
    const store = createDatabasePlanningStore({
      seed: swapSeed,
      newId: nextId,
      database: {
        write: (write) => {
          writes.push(write);
          return Promise.resolve({ ok: true });
        },
        writeSection: () => Promise.resolve({ ok: true }),
        writeDependency: (write) => {
          writes.push(write);
          return Promise.resolve({ ok: true });
        },
      },
      onRefused: () => {},
      onLoopRefused: () => {},
      onFailed: (error) => {
        throw error;
      },
      revalidate: () => {},
    });
    await openDiagramOn(store, { diagramLayout: layout() });
    runtime?.layOutEverything();
    editor.clearHistory();
    await settled();

    await rightClickSwap("a", "c");
    await swapItem().click();
    await settled();
    runtime?.replay(() => editor.undo());
    await settled();
    await store.settled();

    expect(writes).toEqual([
      { type: "swap", goalId: "a", otherGoalId: "c" },
      { type: "swap", goalId: "a", otherGoalId: "c" },
    ]);
  });

  it("flips an arrow between the two goals", async () => {
    const { store } = await open();

    await rightClickSwap("a", "b");
    await swapItem().click();
    await settled();

    expect(store.getState().dependencies).toEqual([
      { prerequisiteId: "b", dependentId: "a" },
    ]);
    expect(arrowDependency(editor, onlyArrow().id)).toEqual({
      prerequisiteId: "b",
      dependentId: "a",
    });
  });

  it("is hidden unless exactly two placed goals are selected", async () => {
    await open();

    await rightClickSwap("a");
    await expect
      .element(page.getByText("Rename", { exact: true }))
      .toBeVisible();
    expect(swapItem().elements()).toHaveLength(0);
    editor.menus.clearOpenMenus();

    await rightClickSwap("a", "b", "c");
    await expect
      .element(page.getByText("Priority", { exact: true }))
      .toBeVisible();
    expect(swapItem().elements()).toHaveLength(0);
  });

  it("is one undo step, and redo swaps them again", async () => {
    const { store } = await open();
    const a = centreOf(boxOf("a").id);
    const c = centreOf(boxOf("c").id);
    await rightClickSwap("a", "c");
    await swapItem().click();
    await settled();

    runtime?.replay(() => editor.undo());
    await settled();

    expectCentredOn("a", a);
    expectCentredOn("c", c);
    expect(store.getState().dependencies).toEqual([
      { prerequisiteId: "a", dependentId: "b" },
    ]);
    expect(lessonOf(store, "a")).toBe("lesson-1");
    expect(lessonOf(store, "c")).toBe("lesson-2");
    expect(arrowDependency(editor, onlyArrow().id)).toEqual({
      prerequisiteId: "a",
      dependentId: "b",
    });

    runtime?.replay(() => editor.redo());
    await settled();

    expectCentredOn("a", c);
    expectCentredOn("c", a);
    expect(store.getState().dependencies).toEqual([
      { prerequisiteId: "c", dependentId: "b" },
    ]);
    expect(lessonOf(store, "a")).toBe("lesson-2");
  });

  it("each lands in the other's Lesson box, and stays there", async () => {
    const { store } = await open();
    const farC = boxOf("c");
    editor.updateShape({ id: farC.id, type: farC.type, x: 2000, y: 0 });
    await settled();
    lessonBoxAround("lesson-1", "a");
    lessonBoxAround("lesson-2", "c");
    await settled();
    expect(lessonOf(store, "a")).toBe("lesson-1");
    expect(lessonOf(store, "c")).toBe("lesson-2");
    const a = centreOf(boxOf("a").id);
    const c = centreOf(boxOf("c").id);

    await rightClickSwap("a", "c");
    await swapItem().click();
    await settled();

    expect(lessonOf(store, "a")).toBe("lesson-2");
    expect(lessonOf(store, "c")).toBe("lesson-1");
    expectCentredOn("a", c);
    expectCentredOn("c", a);
  });

  it("keeps a bent arrow's bend where it is drawn", async () => {
    const { diagramLayout } = await open();
    editor.updateShape({
      id: onlyArrow().id,
      type: "arrow",
      props: { bend: 120 },
    });
    await settled();
    expect(diagramLayout.bend("a", "b")?.bend).toBe(120);

    await rightClickSwap("a", "c");
    await swapItem().click();
    await settled();

    expect(onlyArrow().props.bend).toBe(120);
    expect(diagramLayout.bend("c", "b")?.bend).toBe(120);
    expect(diagramLayout.bend("a", "b")).toBeUndefined();
  });
});
