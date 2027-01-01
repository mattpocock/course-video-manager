import { describe, expect, it } from "vitest";
import { page, userEvent } from "@vitest/browser/context";
import {
  createInMemoryPlanningStore,
  type InMemoryPlanningStore,
  type PlanningSeed,
} from "@/packages/planning-diagram/store";
import { lessonBoxes } from "./canvas-facts";
import { planningPaletteCommands } from "./planning-palette";
import { SECTION_COLOURS, type SectionColourName } from "./section-colours";
import { createTrayFolding } from "./tray-folding";
import {
  cameraSettled,
  editor,
  mountPlanningCanvas,
  nextFrame,
  nextId,
  openDiagramOn,
  runtime,
} from "./planning-canvas-harness";

mountPlanningCanvas();

const goal = (
  id: string,
  lessonId: string,
  sectionId: string,
  title: string
) => ({
  id,
  lessonId,
  sectionId,
  title,
  priority: 2,
});

const moveSeed: PlanningSeed = {
  sections: [
    { id: "s1", title: "Synthetic Section" },
    { id: "s2", title: "Second Synthetic Section" },
    { id: "s3", title: "A third synthetic Section with a long full title" },
  ],
  lessons: [
    { id: "l1", sectionId: "s1", title: "First synthetic Lesson" },
    { id: "l2", sectionId: "s1", title: "Second synthetic Lesson" },
    { id: "l3", sectionId: "s2", title: "Third synthetic Lesson" },
  ],
  goals: [
    goal("a", "l1", "s1", "Read a synthetic annotation"),
    goal("b", "l2", "s1", "Write a synthetic generic"),
    goal("c", "l3", "s2", "Infer a synthetic return"),
  ],
  dependencies: [{ prerequisiteId: "b", dependentId: "a" }],
};

const current = () => {
  if (!runtime) throw new Error("no runtime");
  return runtime;
};

const open = async () => {
  const store = createInMemoryPlanningStore(moveSeed, { newId: nextId });
  await openDiagramOn(store);
  const command = planningPaletteCommands(
    current(),
    createTrayFolding("lesson-moves-course")
  ).find((c) => c.id === "add-missing-lessons");
  if (!command) throw new Error("no add-missing-lessons command");
  command.run();
  await nextFrame();
  await cameraSettled();
  return store;
};

const openMenuOn = async (lessonTitle: string) => {
  if (document.querySelector('[data-testid="context-menu"]')) {
    await userEvent.keyboard("{Escape}");
    await expect
      .poll(() => document.querySelector('[data-testid="context-menu"]'))
      .toBeNull();
  }
  editor.selectNone();
  await userEvent.click(page.getByText(lessonTitle), { button: "right" });
};

const item = (id: string) => page.getByTestId(`context-menu.${id}`);

const lessonOrder = (store: InMemoryPlanningStore, sectionId: string) =>
  store
    .getState()
    .lessons.filter((l) => l.sectionId === sectionId)
    .map((l) => l.id);

const lessonBoxOf = (lessonId: string) => {
  const box = lessonBoxes(editor).find((b) => b.props.lessonId === lessonId);
  if (!box) throw new Error(`no box for ${lessonId}`);
  return box;
};

const rgbOf = (colour: SectionColourName | null) => {
  if (colour === null) throw new Error("no Section colour");
  const hex = SECTION_COLOURS[colour];
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
};

const sectionPillOf = (goalTitle: string, sectionTitle: string) => {
  const box = page.getByText(goalTitle).element().closest(".tl-shape");
  const pill = [...(box?.querySelectorAll("span") ?? [])].find(
    (s) => s.textContent === sectionTitle
  );
  return pill ? getComputedStyle(pill).color : null;
};

const lessonTitleColour = (lessonTitle: string) =>
  getComputedStyle(page.getByText(lessonTitle).element()).color;

const hasOrderViolation = (goalTitle: string) => {
  const box = page.getByText(goalTitle).element().closest(".tl-shape");
  if (!box) throw new Error(`no box showing ${goalTitle}`);
  return [...box.querySelectorAll("span")].some(
    (s) => s.textContent === "Order violation"
  );
};

describe("Move Up and Move Down in a Lesson's menu", () => {
  it("Move Up swaps the Lesson with the one before it, and the Order Violation clears at once", async () => {
    const store = await open();
    await expect
      .poll(() => hasOrderViolation("Read a synthetic annotation"))
      .toBe(true);

    await openMenuOn("Second synthetic Lesson");
    const up = item("planning-move-lesson-up");
    await expect.element(up).toHaveTextContent(/^Move Up$/);
    await up.click();

    expect(lessonOrder(store, "s1")).toEqual(["l2", "l1"]);
    expect(lessonOrder(store, "s2")).toEqual(["l3"]);
    await expect
      .poll(() => hasOrderViolation("Read a synthetic annotation"))
      .toBe(false);
  });

  it("Move Down swaps the Lesson with the one after it", async () => {
    const store = await open();

    await openMenuOn("First synthetic Lesson");
    const down = item("planning-move-lesson-down");
    await expect.element(down).toHaveTextContent(/^Move Down$/);
    await down.click();

    expect(lessonOrder(store, "s1")).toEqual(["l2", "l1"]);
  });

  it("leaves out Move Up on the first Lesson of its Section and Move Down on the last, as the canvas menu does with any disabled item", async () => {
    await open();
    const offered = async () => {
      await expect.element(item("planning-rename-lesson")).toBeVisible();
      return ["up", "down"].filter(
        (direction) =>
          item(`planning-move-lesson-${direction}`).elements().length > 0
      );
    };

    await openMenuOn("First synthetic Lesson");
    expect(await offered()).toEqual(["down"]);

    await openMenuOn("Second synthetic Lesson");
    expect(await offered()).toEqual(["up"]);

    await openMenuOn("Third synthetic Lesson");
    expect(await offered()).toEqual([]);
  });
});

describe("Move to Section in a Lesson's menu", () => {
  it("lists the other Sections by full title", async () => {
    await open();

    await openMenuOn("First synthetic Lesson");
    const trigger = page.getByTestId(
      "context-menu-sub.planning-lesson-move-to-section-button"
    );
    await expect.element(trigger).toHaveTextContent(/^Move to Section$/);
    await trigger.click();

    await expect
      .element(item("planning-move-lesson-to-s2"))
      .toHaveTextContent(/^Second Synthetic Section$/);
    await expect
      .element(item("planning-move-lesson-to-s3"))
      .toHaveTextContent(/^A third synthetic Section with a long full title$/);
    await expect
      .element(item("planning-move-lesson-to-s1"))
      .not.toBeInTheDocument();
    const label = item("planning-move-lesson-to-s3")
      .element()
      .querySelector(".tlui-button__label");
    if (!label) throw new Error("no label");
    expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
  });

  it("moves the Lesson to the end of the chosen Section, its goals with it, in the new Section's colour", async () => {
    const store = await open();

    await openMenuOn("First synthetic Lesson");
    await page
      .getByTestId("context-menu-sub.planning-lesson-move-to-section-button")
      .click();
    await item("planning-move-lesson-to-s2").click();

    expect(lessonOrder(store, "s1")).toEqual(["l2"]);
    expect(lessonOrder(store, "s2")).toEqual(["l3", "l1"]);
    expect(store.getState().goals.find((g) => g.id === "a")).toMatchObject({
      lessonId: "l1",
      sectionId: "s2",
    });
    const newColour = rgbOf(current().colourOf("s2"));
    expect(newColour).not.toBe(rgbOf(current().colourOf("s1")));
    await expect.poll(() => lessonBoxOf("l1").props.sectionId).toBe("s2");
    await expect
      .poll(() => lessonTitleColour("First synthetic Lesson"))
      .toBe(newColour);
    await expect
      .poll(() =>
        sectionPillOf("Read a synthetic annotation", "Second Synthetic Section")
      )
      .toBe(newColour);
  });
});
