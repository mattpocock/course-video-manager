import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render } from "vitest-browser-react/pure";
import { page, userEvent } from "@vitest/browser/context";
import { createMemoryRouter, RouterProvider } from "react-router";
import { Toaster } from "@/components/ui/sonner";
import type { PlanningSeed } from "@/packages/planning-diagram/store";
import type { VideosByLesson } from "./lesson-videos";
import { PlanningDiagramPage } from "./planning-diagram-page";

const COURSE = "delete-lesson-course";
const LESSON = "lesson-of-section-1";

const seed: PlanningSeed = {
  sections: [{ id: "section-1", title: "Synthetic Section" }],
  lessons: [{ id: LESSON, sectionId: "section-1", title: "Synthetic Lesson" }],
  goals: [
    {
      id: "a",
      lessonId: LESSON,
      sectionId: "section-1",
      title: "Read a synthetic annotation",
      priority: 2,
    },
    {
      id: "b",
      lessonId: LESSON,
      sectionId: "section-1",
      title: "Write a synthetic generic",
      priority: 2,
    },
  ],
  dependencies: [],
};

let courseEditorEvents: unknown[];
let goalWrites: unknown[];

beforeEach(async () => {
  await page.viewport(1440, 900);
  courseEditorEvents = [];
  goalWrites = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/course-editor") {
      courseEditorEvents.push(JSON.parse(String(init?.body)));
      return Response.json({ success: true });
    }
    if (url.endsWith("/planning-goals")) {
      goalWrites.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: true });
    }
    if (url.endsWith("/diagram-layout")) {
      return Response.json({ ok: true });
    }
    if (url.endsWith("/planning-diagram")) {
      return Response.json({ ok: true, rev: 1 });
    }
    return Response.json(
      { ok: false, refused: "not in this test" },
      { status: 409 }
    );
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function openPage(videos: VideosByLesson = { [LESSON]: [] }) {
  const router = createMemoryRouter(
    [
      {
        id: "root",
        path: "/",
        loader: () => ({ tldrawLicenseKey: undefined }),
        HydrateFallback: () => null,
        element: (
          <div style={{ position: "fixed", inset: 0 }}>
            <Toaster />
            <PlanningDiagramPage
              courseId={COURSE}
              courseName="Synthetic course"
              seed={seed}
              videos={videos}
              draft={{
                id: "version-1",
                maxSectionOrder: 1,
                sectionRevs: {},
                lessonRevs: {},
              }}
              diagram={{ document: null, rev: 0 }}
              diagramLayout={[]}
              revalidate={() => {}}
            />
          </div>
        ),
      },
    ],
    {
      hydrationData: { loaderData: { root: { tldrawLicenseKey: undefined } } },
    }
  );
  render(<RouterProvider router={router} />);
}

const tray = () => page.getByRole("complementary");
const canvas = () => {
  const element = document.querySelector(".tl-container");
  if (!element) throw new Error("no canvas");
  return page.elementLocator(element);
};

async function dropLessonOnCanvas() {
  const heading = tray().getByRole("heading", { name: "Synthetic Lesson" });
  await expect.element(heading).toBeInTheDocument();
  const row = heading.element().closest("[draggable=true]");
  const target = canvas().element();
  if (!row) throw new Error("no Lesson row");
  const dataTransfer = new DataTransfer();
  const { left, top, width, height } = target.getBoundingClientRect();
  const at = {
    bubbles: true,
    cancelable: true,
    dataTransfer,
    clientX: left + width / 2,
    clientY: top + height / 2,
  };
  row.dispatchEvent(new DragEvent("dragstart", at));
  target.dispatchEvent(new DragEvent("dragover", at));
  target.dispatchEvent(new DragEvent("drop", at));
  await expect
    .element(canvas().getByText("Synthetic Lesson", { exact: true }))
    .toBeInTheDocument();
}

const goalBox = (title: string) => {
  const element = canvas()
    .getByText(title, { exact: true })
    .element()
    .closest(".tl-shape");
  if (!element) throw new Error(`no box for ${title}`);
  return element;
};

const positionOf = (title: string) => {
  const { left, top } = goalBox(title).getBoundingClientRect();
  return { left, top };
};

async function openLessonMenu() {
  await userEvent.click(
    canvas().getByText("Synthetic Lesson", { exact: true }),
    { button: "right" }
  );
}

const menuItem = (id: string) => page.getByTestId(`context-menu.${id}`);
const dialog = () => page.getByRole("dialog");
const unplacedLessonRow = () =>
  tray()
    .getByRole("heading", { name: "Synthetic Lesson" })
    .element()
    .closest("[draggable=true]");

async function selectLessonBox() {
  await userEvent.click(
    canvas().getByText("Synthetic Lesson", { exact: true })
  );
}

for (const key of ["Delete", "Backspace"]) {
  it(`the ${key} key on a selected Lesson box asks first, deleting nothing`, async () => {
    openPage();
    await dropLessonOnCanvas();
    await selectLessonBox();

    await userEvent.keyboard(`{${key}}`);

    await expect
      .element(dialog().getByRole("button", { name: "Remove from Diagram" }))
      .toHaveFocus();
    await expect
      .element(dialog().getByRole("button", { name: "Delete Lesson" }))
      .toBeVisible();
    await expect
      .element(canvas().getByText("Synthetic Lesson", { exact: true }))
      .toBeInTheDocument();
    expect(courseEditorEvents).toEqual([]);
  });
}

it("Remove from Diagram takes the Lesson box off the canvas: its goals stay where they are, in no Lesson, and the Lesson goes back to the tray", async () => {
  openPage();
  await dropLessonOnCanvas();
  await expect
    .element(canvas().getByText("Read a synthetic annotation"))
    .toBeInTheDocument();
  const before = positionOf("Read a synthetic annotation");

  await openLessonMenu();
  const remove = menuItem("planning-remove-lesson-from-diagram");
  await expect.element(remove).toHaveTextContent(/^Remove from Diagram$/);
  await remove.click();

  await expect
    .element(canvas().getByText("Synthetic Lesson", { exact: true }))
    .not.toBeInTheDocument();
  expect(unplacedLessonRow()).not.toBeNull();
  expect(positionOf("Read a synthetic annotation")).toEqual(before);
  await expect
    .element(canvas().getByText("Write a synthetic generic"))
    .toBeInTheDocument();
  await expect
    .poll(() => goalBox("Read a synthetic annotation").textContent)
    .toContain("No Lesson");
  expect(goalBox("Write a synthetic generic").textContent).toContain(
    "No Lesson"
  );
  expect(courseEditorEvents).toEqual([]);

  await userEvent.keyboard("{Control>}z{/Control}");
  await expect
    .element(canvas().getByText("Synthetic Lesson", { exact: true }))
    .toBeInTheDocument();
  await expect
    .poll(() => goalBox("Read a synthetic annotation").textContent)
    .toContain("Synthetic Section");
});

it("Delete asks first, then deletes the Lesson and frees its goals, which keep their boxes where they are", async () => {
  openPage();
  await dropLessonOnCanvas();
  await expect
    .element(canvas().getByText("Read a synthetic annotation"))
    .toBeInTheDocument();
  const before = positionOf("Read a synthetic annotation");

  await openLessonMenu();
  const remove = menuItem("planning-remove-lesson-from-diagram");
  const del = menuItem("planning-delete-lesson");
  await expect.element(del).toHaveTextContent(/^Delete$/);
  await expect.element(remove).toBeInTheDocument();
  await del.click();

  await expect
    .element(dialog().getByRole("button", { name: "Remove from Diagram" }))
    .toHaveFocus();
  expect(courseEditorEvents).toEqual([]);
  await userEvent.click(
    dialog().getByRole("button", { name: "Delete Lesson", exact: true })
  );

  await expect.element(dialog()).not.toBeInTheDocument();
  await expect
    .poll(() => courseEditorEvents)
    .toEqual([
      { type: "delete-lesson", lessonId: LESSON, refuseIfHasVideos: true },
    ]);
  await expect
    .element(canvas().getByText("Synthetic Lesson", { exact: true }))
    .not.toBeInTheDocument();
  await expect
    .element(tray().getByRole("heading", { name: "Synthetic Lesson" }))
    .not.toBeInTheDocument();
  expect(positionOf("Read a synthetic annotation")).toEqual(before);
  await expect
    .poll(() => goalBox("Read a synthetic annotation").textContent)
    .toContain("No Lesson");
  expect(goalBox("Write a synthetic generic").textContent).toContain(
    "No Lesson"
  );
});

it("the Delete dialog's Remove from Diagram takes the box off and frees its goals, deleting nothing", async () => {
  openPage();
  await dropLessonOnCanvas();

  await openLessonMenu();
  await menuItem("planning-delete-lesson").click();
  await userEvent.click(
    dialog().getByRole("button", { name: "Remove from Diagram" })
  );

  await expect.element(dialog()).not.toBeInTheDocument();
  await expect
    .element(canvas().getByText("Synthetic Lesson", { exact: true }))
    .not.toBeInTheDocument();
  expect(unplacedLessonRow()).not.toBeNull();
  await expect
    .poll(() => goalBox("Read a synthetic annotation").textContent)
    .toContain("No Lesson");
  expect(courseEditorEvents).toEqual([]);
});

const selectGoalWithLessonBox = async () => {
  await selectLessonBox();
  await userEvent.click(canvas().getByText("Read a synthetic annotation"), {
    modifiers: ["Shift"],
  });
};

const deletedGoals = () =>
  goalWrites.flatMap((write) =>
    typeof write === "object" &&
    write !== null &&
    "type" in write &&
    write.type === "delete" &&
    "goalId" in write
      ? [write.goalId]
      : []
  );

it("deleting a Lesson box with a goal asks about the Lesson only, then deletes the goal", async () => {
  openPage();
  await dropLessonOnCanvas();
  await selectGoalWithLessonBox();

  await userEvent.keyboard("{Delete}");
  await expect
    .element(dialog().getByRole("button", { name: "Delete Lesson" }))
    .toBeVisible();
  await userEvent.click(
    dialog().getByRole("button", { name: "Remove from Diagram" })
  );

  await expect.element(dialog()).not.toBeInTheDocument();
  await expect
    .element(canvas().getByText("Synthetic Lesson", { exact: true }))
    .not.toBeInTheDocument();
  await expect
    .element(page.getByText("Read a synthetic annotation"))
    .not.toBeInTheDocument();
  await expect.poll(deletedGoals).toEqual(["a"]);
  await expect
    .element(canvas().getByText("Write a synthetic generic"))
    .toBeInTheDocument();
  expect(courseEditorEvents).toEqual([]);
});

it("cancelling the Lesson question for a Lesson box with a goal deletes nothing", async () => {
  openPage();
  await dropLessonOnCanvas();
  await selectGoalWithLessonBox();

  await userEvent.keyboard("{Delete}");
  await userEvent.click(dialog().getByRole("button", { name: "Cancel" }));

  await expect.element(dialog()).not.toBeInTheDocument();
  await expect
    .element(canvas().getByText("Read a synthetic annotation"))
    .toBeInTheDocument();
  expect(deletedGoals()).toEqual([]);
});

it("cutting a Lesson box with a goal asks about the Lesson, then sends the goal to Unplaced goals", async () => {
  openPage();
  await dropLessonOnCanvas();
  await selectGoalWithLessonBox();

  await userEvent.keyboard("{Control>}x{/Control}");
  await userEvent.click(
    dialog().getByRole("button", { name: "Remove from Diagram" })
  );

  await expect.element(dialog()).not.toBeInTheDocument();
  await expect
    .element(canvas().getByText("Read a synthetic annotation"))
    .not.toBeInTheDocument();
  await expect
    .element(tray().getByText("Read a synthetic annotation"))
    .toBeInTheDocument();
  expect(deletedGoals()).toEqual([]);
});

for (const key of ["Delete", "Backspace"]) {
  it(`the ${key} key deletes a selected goal at once, asking nothing, and Ctrl+Z brings it back`, async () => {
    openPage();
    await dropLessonOnCanvas();
    await userEvent.click(canvas().getByText("Read a synthetic annotation"));

    await userEvent.keyboard(`{${key}}`);

    await expect
      .element(page.getByText("Read a synthetic annotation"))
      .not.toBeInTheDocument();
    expect(dialog().elements()).toHaveLength(0);
    await expect.poll(deletedGoals).toEqual(["a"]);

    await userEvent.keyboard("{Control>}z{/Control}");
    await expect
      .element(canvas().getByText("Read a synthetic annotation"))
      .toBeInTheDocument();
  });
}

it("Ctrl+X on a goal sends it to Unplaced goals without deleting it", async () => {
  openPage();
  await dropLessonOnCanvas();
  await userEvent.click(canvas().getByText("Read a synthetic annotation"));

  await userEvent.keyboard("{Control>}x{/Control}");

  await expect
    .element(canvas().getByText("Read a synthetic annotation"))
    .not.toBeInTheDocument();
  await expect
    .element(tray().getByText("Read a synthetic annotation"))
    .toBeInTheDocument();
  expect(dialog().elements()).toHaveLength(0);
  expect(deletedGoals()).toEqual([]);
});

it("cutting a Lesson box asks first too", async () => {
  openPage();
  await dropLessonOnCanvas();
  await selectLessonBox();

  await userEvent.keyboard("{Control>}x{/Control}");

  await expect
    .element(dialog().getByRole("button", { name: "Delete Lesson" }))
    .toBeVisible();
  await expect
    .element(canvas().getByText("Synthetic Lesson", { exact: true }))
    .toBeInTheDocument();
});

it("still asks about a Lesson that has Videos, saying why it can't be deleted, and can still remove it", async () => {
  openPage({ [LESSON]: [{ id: "video-1", title: "Problem" }] });
  await dropLessonOnCanvas();
  await selectLessonBox();

  await userEvent.keyboard("{Delete}");

  await expect
    .element(
      dialog().getByText(
        "Synthetic Lesson has Videos, so it can't be deleted. Delete its Videos first."
      )
    )
    .toBeVisible();
  await expect
    .element(dialog().getByRole("button", { name: "Delete Lesson" }))
    .toBeDisabled();
  await userEvent.click(
    dialog().getByRole("button", { name: "Remove from Diagram" })
  );
  await expect
    .element(canvas().getByText("Synthetic Lesson", { exact: true }))
    .not.toBeInTheDocument();
  expect(courseEditorEvents).toEqual([]);
});

const planningMenuItems = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '[data-testid^="context-menu.planning-"]'
    ),
  ].map((item) => ({
    id: item.dataset.testid?.replace("context-menu.", ""),
    hasIcon: item.querySelector("svg") !== null,
  }));

const copiedText = () => {
  const writeText = vi
    .spyOn(navigator.clipboard, "writeText")
    .mockResolvedValue(undefined);
  return () => writeText.mock.calls.at(-1)?.[0];
};

it("the Lesson box menu goes edit, create, move, copy, then danger, every item with an icon", async () => {
  openPage();
  await dropLessonOnCanvas();

  await openLessonMenu();
  await expect.element(menuItem("planning-lesson-copy-link")).toBeVisible();

  expect(planningMenuItems()).toEqual(
    [
      "planning-rename-lesson",
      "planning-add-video",
      "planning-lesson-copy-link",
      "planning-remove-lesson-from-diagram",
      "planning-delete-lesson",
    ].map((id) => ({ id, hasIcon: true }))
  );
});

it("Copy Link on a Lesson box copies the Lesson's link", async () => {
  const copied = copiedText();
  openPage();
  await dropLessonOnCanvas();

  await openLessonMenu();
  await menuItem("planning-lesson-copy-link").click();

  await expect
    .poll(copied)
    .toMatch(
      new RegExp(
        `^https?://[^/]+/courses/${COURSE}/sections/section-1#${LESSON}$`
      )
    );
});

it("Copy Link on a goal box copies the link that opens it on the Planning Diagram", async () => {
  const copied = copiedText();
  openPage();
  await dropLessonOnCanvas();

  await userEvent.click(canvas().getByText("Read a synthetic annotation"));
  await userEvent.click(canvas().getByText("Read a synthetic annotation"), {
    button: "right",
  });
  await menuItem("planning-goal-copy-link").click();

  await expect
    .poll(copied)
    .toMatch(
      new RegExp(
        `^https?://[^/]+/courses/${COURSE}/planning\\?learning-goal=a$`
      )
    );
});

it("a Lesson in the tray answers a right-click with Add Video and Copy Link", async () => {
  openPage();
  await userEvent.click(
    tray().getByRole("heading", { name: "Synthetic Lesson" }),
    { button: "right" }
  );

  await expect
    .element(page.getByRole("menuitem", { name: "Add Video" }))
    .toBeVisible();
  await expect
    .element(page.getByRole("menuitem", { name: "Copy Link" }))
    .toBeVisible();
});
