import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react/pure";
import { page, userEvent } from "@vitest/browser/context";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "@/components/ui/toast";
import { removeStoredByPrefix } from "@/hooks/use-local-storage";
import {
  createDatabasePlanningStore,
  type SectionWrite,
} from "@/packages/planning-diagram/database-store";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
  type PlanningStore,
} from "@/packages/planning-diagram/store";
import { goalBoxes } from "./canvas-facts";
import {
  editor,
  mountPlanningCanvas,
  nextFrame,
  nextId,
  openDiagramOn,
  runtime,
} from "./planning-canvas-harness";
import { PlanningTray } from "./planning-tray";
import { createTrayFolding } from "./tray-folding";
import { pickUp } from "./tray-lesson-drag-driver";

mountPlanningCanvas();

const COURSE = "tray-order-preview-course";

const goal = (id: string, lessonId: string, sectionId: string) => ({
  id,
  lessonId,
  sectionId,
  title: `Synthetic goal ${id}`,
  priority: 2,
});

const orderSeed: PlanningSeed = {
  sections: [
    { id: "section-1", title: "Synthetic Section" },
    { id: "section-2", title: "Second Synthetic Section" },
  ],
  lessons: [
    { id: "lesson-1", sectionId: "section-1", title: "First Lesson" },
    { id: "lesson-2", sectionId: "section-1", title: "Second Lesson" },
    { id: "lesson-3", sectionId: "section-2", title: "Third Lesson" },
  ],
  goals: [
    goal("a", "lesson-1", "section-1"),
    goal("b", "lesson-2", "section-1"),
    goal("c", "lesson-3", "section-2"),
  ],
  dependencies: [
    { prerequisiteId: "a", dependentId: "b" },
    { prerequisiteId: "b", dependentId: "c" },
  ],
};

const current = () => {
  if (!runtime) throw new Error("no runtime");
  return runtime;
};

let tray: { unmount: () => void } | null = null;
afterEach(async () => {
  toast.dismiss();
  await expect
    .poll(() => document.querySelectorAll("[data-sonner-toast]").length)
    .toBe(0);
  tray?.unmount();
  tray = null;
  removeStoredByPrefix([`planning-diagram:${COURSE}:`]);
});

const inTray = () => page.getByRole("complementary");

function openWithDatabase() {
  const writes: SectionWrite[] = [];
  const database = createInMemoryPlanningStore(orderSeed, { newId: nextId });
  const store = createDatabasePlanningStore({
    seed: orderSeed,
    newId: nextId,
    database: {
      write: () => Promise.resolve({ ok: true }),
      writeDependency: () => Promise.resolve({ ok: true }),
      writeSection: (write) => {
        writes.push(write);
        if (write.type === "reorder-lessons")
          database.reorderLessons(write.sectionId, write.lessonIds);
        if (write.type === "move-lesson-to-section")
          database.moveLessonToSection(
            write.lessonId,
            write.targetSectionId,
            write.beforeLessonId
          );
        return Promise.resolve({ ok: true });
      },
    },
    onRefused: () => {},
    onLoopRefused: () => {},
    onFailed: () => {},
    revalidate: () => store.adoptDatabase(database.getState()),
  });
  return { store, writes };
}

async function open() {
  const opened = openWithDatabase();
  await openDiagramOn(opened.store);
  current().unplace(goalBoxes(editor).map((box) => box.id));
  await nextFrame();
  tray = render(
    <div>
      <Toaster />
      <div
        style={{ position: "fixed", top: 0, right: 0, bottom: 0, zIndex: 1000 }}
      >
        <PlanningTray runtime={current()} folding={createTrayFolding(COURSE)} />
      </div>
    </div>
  );
  return opened;
}

const dropLineCount = () =>
  inTray().getByRole("separator", { name: "Drop here" }).element().textContent;

const goalBoxElement = (goalId: string) => {
  const element = editor
    .getContainer()
    .querySelector(`[aria-label="Synthetic goal ${goalId}"]`);
  if (!element) throw new Error(`no box for goal ${goalId}`);
  return element;
};

const trayGoal = (goalId: string) =>
  inTray()
    .getByRole("button", { name: `Synthetic goal ${goalId}` })
    .element();

const order = (store: PlanningStore, sectionId: string) =>
  store
    .getState()
    .lessons.filter((l) => l.sectionId === sectionId)
    .map((l) => l.id);

describe("dragging a Lesson in the tray previews the order flags", () => {
  it("shows a flag the move would add as a dashed pill, in the tray and on the canvas, and counts it on the drop line", async () => {
    await open();

    let drag = await pickUp("First Lesson");
    await drag.over("Second Lesson", "after");
    await expect.poll(dropLineCount).toBe("+1 Order violation");
    await expect
      .poll(() => trayGoal("b").querySelector("ins")?.textContent)
      .toBe("+ Order violation");
    expect(trayGoal("a").querySelector("ins")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await drag.drop();

    current().placeGoal("b");
    await nextFrame();
    drag = await pickUp("First Lesson");
    await drag.over("Second Lesson", "after");
    await expect
      .poll(() => goalBoxElement("b").querySelector("ins")?.textContent)
      .toBe("+ Order violation");
    await userEvent.keyboard("{Escape}");
    await drag.drop();
  });

  it("strikes through a flag the move would clear, and counts it as cleared", async () => {
    const { store } = await open();
    current().reorderLessons("section-1", ["lesson-2", "lesson-1"]);
    current().placeGoal("b");
    await store.settled();
    await nextFrame();
    expect(goalBoxElement("b").querySelector("del")).toBeNull();
    expect(goalBoxElement("b").textContent).toContain("Order violation");

    const drag = await pickUp("First Lesson");
    await drag.over("Second Lesson", "before");

    await expect.poll(dropLineCount).toBe("-1 Order violation");
    await expect
      .poll(() => goalBoxElement("b").querySelector("del")?.textContent)
      .toBe("Order violation");
    await userEvent.keyboard("{Escape}");
    await drag.drop();
  });

  it("reads 'no flag change' where the move changes no order flag, and follows the drop line", async () => {
    await open();

    const drag = await pickUp("Third Lesson");
    await drag.over("Second Lesson", "after");
    await expect.poll(dropLineCount).toBe("no flag change");
    await drag.over("First Lesson", "before");
    await expect.poll(dropLineCount).toBe("+1 Order violation");
    await drag.over("Second Lesson", "before");
    await expect.poll(dropLineCount).toBe("+1 Order violation");
    await drag.over("Second Lesson", "after");
    await expect.poll(dropLineCount).toBe("no flag change");
    await userEvent.keyboard("{Escape}");
    await drag.drop();
  });

  it("leaves nothing behind after a drop, a cancel, or leaving the tray", async () => {
    await open();
    const nothingPreviewed = () =>
      expect
        .poll(() => ({
          preview: current().orderFlagPreview.get(),
          pills: document.querySelectorAll("ins, del").length,
        }))
        .toEqual({ preview: null, pills: 0 });

    let drag = await pickUp("First Lesson");
    await drag.over("Second Lesson", "after");
    await userEvent.keyboard("{Escape}");
    await drag.drop();
    await nothingPreviewed();

    drag = await pickUp("First Lesson");
    await drag.over("Second Lesson", "after");
    await drag.drop();
    await nothingPreviewed();

    drag = await pickUp("First Lesson");
    await drag.over("Second Lesson", "before");
    await expect.poll(() => current().orderFlagPreview.get()).not.toBeNull();
    const tray = inTray().element().getBoundingClientRect();
    await drag.to({ x: tray.left / 2, y: tray.top + tray.height / 2 });
    await nothingPreviewed();
    await drag.drop();
    await nothingPreviewed();
  });
});

describe("dropping a Lesson in the tray", () => {
  const toastCount = () =>
    document.querySelectorAll("[data-sonner-toast]").length;

  it("goes through with no toast, whether or not it changes a flag", async () => {
    const { store } = await open();

    let drag = await pickUp("First Lesson");
    await drag.over("Second Lesson", "after");
    await drag.drop();
    await store.settled();
    expect(order(store, "section-1")).toEqual(["lesson-2", "lesson-1"]);

    drag = await pickUp("Third Lesson");
    await drag.over("First Lesson", "after");
    await drag.drop();
    await store.settled();
    expect(order(store, "section-1")).toEqual([
      "lesson-2",
      "lesson-1",
      "lesson-3",
    ]);

    await nextFrame();
    await nextFrame();
    expect(toastCount()).toBe(0);
  });

  it("puts a reordered Lesson back with undo, in the store and the Draft, and redo moves it again", async () => {
    const { store, writes } = await open();

    const drag = await pickUp("First Lesson");
    await drag.over("Second Lesson", "after");
    await drag.drop();
    await store.settled();
    current().replay(() => editor.undo());
    await store.settled();

    expect(order(store, "section-1")).toEqual(["lesson-1", "lesson-2"]);
    expect(writes).toEqual([
      {
        type: "reorder-lessons",
        sectionId: "section-1",
        lessonIds: ["lesson-2", "lesson-1"],
      },
      {
        type: "reorder-lessons",
        sectionId: "section-1",
        lessonIds: ["lesson-1", "lesson-2"],
      },
    ]);

    current().replay(() => editor.redo());
    await store.settled();
    expect(order(store, "section-1")).toEqual(["lesson-2", "lesson-1"]);
  });

  it("moves a Lesson back into its old Section and place with undo, its goals with it", async () => {
    const { store, writes } = await open();

    const drag = await pickUp("First Lesson");
    await drag.over("Third Lesson", "after");
    await drag.drop();
    await store.settled();
    await nextFrame();
    current().replay(() => editor.undo());
    await store.settled();

    expect(order(store, "section-1")).toEqual(["lesson-1", "lesson-2"]);
    expect(order(store, "section-2")).toEqual(["lesson-3"]);
    expect(store.getState().goals.find((g) => g.id === "a")?.sectionId).toBe(
      "section-1"
    );
    expect(writes.at(-1)).toEqual({
      type: "move-lesson-to-section",
      lessonId: "lesson-1",
      targetSectionId: "section-1",
      beforeLessonId: "lesson-2",
    });
  });

  it("is one undo step per drop", async () => {
    const { store } = await open();

    let drag = await pickUp("First Lesson");
    await drag.over("Second Lesson", "after");
    await drag.drop();
    await store.settled();
    drag = await pickUp("Third Lesson");
    await drag.over("First Lesson", "after");
    await drag.drop();
    await store.settled();

    current().replay(() => editor.undo());
    await store.settled();
    expect(order(store, "section-1")).toEqual(["lesson-2", "lesson-1"]);
    expect(order(store, "section-2")).toEqual(["lesson-3"]);

    current().replay(() => editor.undo());
    await store.settled();
    expect(order(store, "section-1")).toEqual(["lesson-1", "lesson-2"]);
  });
});
