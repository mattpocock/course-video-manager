import { describe, expect, it } from "vitest";
import { page, userEvent } from "@vitest/browser/context";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
} from "@/packages/planning-diagram/store";
import { lessonBoxes } from "./canvas-facts";
import type { VideosByLesson } from "./lesson-videos";
import {
  addVideoRequests,
  boxOf,
  editor,
  lessonVideos,
  mountPlanningCanvas,
  nextFrame,
  nextId,
  openDiagramOn,
  runtime,
  seed,
} from "./planning-canvas-harness";

mountPlanningCanvas();

const LONG_VIDEO_TITLE =
  "A synthetic explainer whose title runs on well past the width of any Lesson box";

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
      title: "Empty synthetic Lesson",
    },
  ],
};

const current = () => {
  if (!runtime) throw new Error("no runtime");
  return runtime;
};

const lessonBoxOf = (lessonId: string) => {
  const box = lessonBoxes(editor).find((b) => b.props.lessonId === lessonId);
  if (!box) throw new Error(`no box for ${lessonId}`);
  return box;
};

const openWithVideos = async (byLesson: VideosByLesson) => {
  await openDiagramOn(
    createInMemoryPlanningStore(lessonSeed, { newId: nextId }),
    { videos: byLesson }
  );
  current().placeMissingLessons();
  await nextFrame();
  return lessonVideos;
};

const boxText = (lessonId: string) => {
  const element = editor
    .getContainer()
    .querySelector(`[data-shape-id="${lessonBoxOf(lessonId).id}"]`);
  if (!element) throw new Error("no Lesson box element");
  return element;
};

describe("a Lesson box's Videos", () => {
  it("lists its Lesson's Videos in order, by full title", async () => {
    await openWithVideos({
      "lesson-of-section-1": [
        { id: "v1", title: "01-problem" },
        { id: "v2", title: "02-solution" },
      ],
    });

    const items = [...boxText("lesson-of-section-1").querySelectorAll("li")];
    expect(items.map((li) => li.textContent)).toEqual([
      "01-problem",
      "02-solution",
    ]);
    expect(boxText("lesson-of-section-2").querySelectorAll("li")).toHaveLength(
      0
    );
  });

  it("never grows to fit a long Video title and many Videos: the box clips them", async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      id: `v${i}`,
      title: `${String(i).padStart(2, "0")}-${LONG_VIDEO_TITLE}`,
    }));
    await openWithVideos({ "lesson-of-section-1": [] });
    const before = lessonBoxOf("lesson-of-section-1").props;

    for (const video of many) lessonVideos.add("lesson-of-section-1", video);
    await expect.element(page.getByText(many[0]?.title ?? "")).toBeVisible();
    for (let i = 0; i < 4; i++) await nextFrame();

    const after = lessonBoxOf("lesson-of-section-1").props;
    expect({ w: after.w, h: after.h }).toEqual({ w: before.w, h: before.h });
    const last = page.getByText(many.at(-1)?.title ?? "").element();
    expect(getComputedStyle(last).textOverflow).not.toBe("ellipsis");
    const box = boxText("lesson-of-section-1");
    expect(last.getBoundingClientRect().bottom).toBeGreaterThan(
      box.getBoundingClientRect().bottom
    );
    expect(last.checkVisibility()).toBe(true);
    const clipper = box.querySelector("[data-lesson-box-clip]");
    expect(clipper && getComputedStyle(clipper).overflow).toBe("hidden");
  });

  it("never grows to fit a long title", async () => {
    await openWithVideos({});
    const before = lessonBoxOf("lesson-of-section-2").props;

    current().renameLesson(
      "lesson-of-section-2",
      Array.from({ length: 8 }, () => LONG_VIDEO_TITLE).join(" ")
    );
    for (let i = 0; i < 4; i++) await nextFrame();

    const after = lessonBoxOf("lesson-of-section-2").props;
    expect({ w: after.w, h: after.h }).toEqual({ w: before.w, h: before.h });
  });

  it("shows a Video added elsewhere", async () => {
    const videos = await openWithVideos({});

    videos.add("lesson-of-section-1", { id: "v1", title: "Problem" });

    await expect
      .element(page.getByText("Problem", { exact: true }))
      .toBeVisible();
  });
});

describe("Add Video", () => {
  it("in the box asks to add a Video to that Lesson, named like the course view names it", async () => {
    await openWithVideos({
      "lesson-of-section-1": [{ id: "v1", title: "Problem" }],
    });

    const button = page
      .elementLocator(boxText("lesson-of-section-1"))
      .getByRole("button", { name: "Add Video", exact: true });
    await expect.element(button).toHaveTextContent(/^Add Video$/);
    await button.click();

    expect(addVideoRequests).toEqual([
      { lessonId: "lesson-of-section-1", title: "Solution" },
    ]);
  });

  it("in the Lesson's menu asks the same, labelled exactly Add Video", async () => {
    await openWithVideos({});

    editor.selectNone();
    await userEvent.click(page.getByText("Empty synthetic Lesson"), {
      button: "right",
    });
    const item = page.getByTestId("context-menu.planning-add-video");
    await expect.element(item).toHaveTextContent(/^Add Video$/);
    await item.click();

    expect(addVideoRequests).toEqual([
      { lessonId: "lesson-of-section-2", title: "Problem" },
    ]);
  });
});

describe("a Lesson box never grows by itself", () => {
  it("keeps its size when a goal of its Lesson is dropped across its edge", async () => {
    await openWithVideos({});
    const box = lessonBoxOf("lesson-of-section-1");
    const before = { w: box.props.w, h: box.props.h };
    const goal = boxOf("a");
    const bounds = editor.getShapePageBounds(goal);
    if (!bounds) throw new Error("no bounds");

    const across = editor.getPointInParentSpace(goal, {
      x: box.x + box.props.w - bounds.w / 2 - 10,
      y: box.y + box.props.h - bounds.h / 2 - 10,
    });
    editor.updateShape({
      id: goal.id,
      type: goal.type,
      x: across.x,
      y: across.y,
    });
    await nextFrame();
    await nextFrame();

    const after = lessonBoxOf("lesson-of-section-1").props;
    expect(current().goal("a")?.lessonId).toBe("lesson-of-section-1");
    expect({ w: after.w, h: after.h }).toEqual(before);
  });
});
