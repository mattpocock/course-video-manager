import { afterAll, afterEach, expect, it } from "vitest";
import { cleanup, render } from "vitest-browser-react/pure";
import { page } from "@vitest/browser/context";
import { createMemoryRouter, RouterProvider } from "react-router";
import type { PlanningSeed } from "@/packages/planning-diagram/store";
import {
  readStored,
  removeStoredByPrefix,
  writeStored,
} from "@/hooks/use-local-storage";
import { PlanningDiagramPage } from "./planning-diagram-page";

const seed: PlanningSeed = {
  sections: [{ id: "section-1", title: "Synthetic Section" }],
  lessons: [
    {
      id: "lesson-of-section-1",
      sectionId: "section-1",
      title: "Synthetic Lesson",
    },
  ],
  goals: [
    {
      id: "a",
      lessonId: "lesson-of-section-1",
      sectionId: "section-1",
      title: "Read a synthetic annotation",
      priority: 2,
    },
    {
      id: "b",
      lessonId: "lesson-of-section-1",
      sectionId: "section-1",
      title: "Write a synthetic generic",
      priority: 2,
    },
  ],
  dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
};

const STORE_KEY = "planning-diagram:course-1:store";
const LEGACY_STORE = JSON.stringify({
  revision: 3,
  writer: "an-old-tab",
  snapshot: {
    state: { ...seed, dependencies: [] },
    deleted: [],
  },
});

const CANVAS_KEY = "planning-diagram:course-1:canvas";
const LEGACY_CANVAS = JSON.stringify({
  schema: { schemaVersion: 2, sequences: {} },
  store: {
    "shape:old-a": {
      id: "shape:old-a",
      typeName: "shape",
      type: "learning-goal",
      props: { goalId: "a" },
    },
  },
});

afterEach(() => cleanup());
afterAll(() => removeStoredByPrefix([STORE_KEY, CANVAS_KEY]));

function openPage() {
  const router = createMemoryRouter(
    [
      {
        id: "root",
        path: "/",
        loader: () => ({ tldrawLicenseKey: undefined }),
        HydrateFallback: () => null,
        element: (
          <div style={{ position: "fixed", inset: 0 }}>
            <PlanningDiagramPage
              courseId="course-1"
              courseName="Synthetic course"
              seed={seed}
              videos={{}}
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
      hydrationData: {
        loaderData: { root: { tldrawLicenseKey: undefined } },
      },
    }
  );

  render(<RouterProvider router={router} />);
}

const tray = () => page.getByRole("complementary");

it("starts with every goal unplaced, leaving the browser's legacy data untouched, when the Course has no saved diagram", async () => {
  writeStored(STORE_KEY, LEGACY_STORE);
  writeStored(CANVAS_KEY, LEGACY_CANVAS);
  openPage();

  await expect
    .element(tray().getByText("Read a synthetic annotation"))
    .toBeInTheDocument();
  await expect
    .element(tray().getByText("Write a synthetic generic"))
    .toBeInTheDocument();
  expect(readStored(STORE_KEY)).toBe(LEGACY_STORE);
  expect(readStored(CANVAS_KEY)).toBe(LEGACY_CANVAS);
});

it("heads the page with the Course and the title only: no counts, no chips, no palette hint", async () => {
  openPage();
  await expect
    .element(tray().getByText("Read a synthetic annotation"))
    .toBeInTheDocument();

  const header = page.getByRole("banner");
  await expect
    .element(header.getByRole("heading", { name: "Planning diagram" }))
    .toBeInTheDocument();
  expect(header.element().textContent).toBe(
    "Synthetic course/Planning diagram"
  );
});

it("places a Lesson dragged from the tray where it is dropped, with its goals inside it", async () => {
  openPage();
  const heading = tray().getByRole("heading", { name: "Synthetic Lesson" });
  await expect.element(heading).toBeInTheDocument();
  const row = heading.element().closest("[draggable=true]");
  const canvas = document.querySelector(".tl-container");
  if (!row || !canvas) throw new Error("no Lesson row or canvas");
  const dataTransfer = new DataTransfer();
  const { left, top, width, height } = canvas.getBoundingClientRect();
  const at = {
    bubbles: true,
    cancelable: true,
    dataTransfer,
    clientX: left + width / 2,
    clientY: top + height / 2,
  };

  row.dispatchEvent(new DragEvent("dragstart", at));
  canvas.dispatchEvent(new DragEvent("dragover", at));
  canvas.dispatchEvent(new DragEvent("drop", at));

  await expect
    .element(
      tray()
        .getByRole("region", { name: "Synthetic Lesson" })
        .getByText("Placed")
    )
    .toBeInTheDocument();
  await expect
    .element(tray().getByText("Read a synthetic annotation"))
    .not.toBeInTheDocument();
  const lessonTitle = page
    .getByText("Synthetic Lesson", { exact: true })
    .elements()
    .find((el) => el.closest(".tl-container"));
  const lessonBox = lessonTitle?.closest(".tl-shape");
  const goalBox = page
    .getByText("Read a synthetic annotation", { exact: true })
    .element()
    .closest(".tl-shape");
  if (!lessonBox || !goalBox) throw new Error("no boxes on the canvas");
  const outer = lessonBox.getBoundingClientRect();
  const inner = goalBox.getBoundingClientRect();
  expect(inner.left).toBeGreaterThanOrEqual(outer.left);
  expect(inner.right).toBeLessThanOrEqual(outer.right);
  expect(inner.top).toBeGreaterThanOrEqual(outer.top);
  expect(inner.bottom).toBeLessThanOrEqual(outer.bottom);
});
