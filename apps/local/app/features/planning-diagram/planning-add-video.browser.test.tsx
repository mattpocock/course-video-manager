import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render } from "vitest-browser-react/pure";
import { page, userEvent } from "@vitest/browser/context";
import { createMemoryRouter, RouterProvider } from "react-router";
import { Toaster } from "@/components/ui/sonner";
import type { PlanningSeed } from "@/packages/planning-diagram/store";
import {
  isPlanningDocument,
  type PlanningDocument,
  type SavedPlanningDocument,
} from "@/packages/planning-diagram/document-store";
import type {
  LayoutWrite,
  SavedLayoutRow,
} from "@/packages/planning-diagram/diagram-layout-store";
import type { PlanningVideo, VideosByLesson } from "./lesson-videos";
import { PlanningDiagramPage } from "./planning-diagram-page";

const COURSE = "add-video-course";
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
  ],
  dependencies: [],
};

const isPlaceWrite = (
  write: unknown
): write is Extract<LayoutWrite, { type: "place" }> =>
  typeof write === "object" &&
  write !== null &&
  "type" in write &&
  write.type === "place";

let server: {
  videos: PlanningVideo[];
  document: PlanningDocument | null;
  rev: number;
  diagramLayout: SavedLayoutRow[];
};
let revalidations = 0;

beforeEach(async () => {
  await page.viewport(1440, 900);
  server = { videos: [], document: null, rev: 0, diagramLayout: [] };
  revalidations = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === `/api/lessons/${LESSON}/add-video`) {
      const body = init?.body;
      const title = body instanceof FormData ? String(body.get("title")) : "";
      if (server.videos.some((v) => v.title === title)) {
        return Response.json(
          `A Video titled "${title}" already exists in this Lesson`,
          { status: 409 }
        );
      }
      const video = { id: `video-${server.videos.length + 1}`, title };
      server.videos.push(video);
      return Response.json({ videoId: video.id });
    }
    if (url.endsWith("/diagram-layout")) {
      const write: unknown = JSON.parse(String(init?.body));
      if (isPlaceWrite(write)) {
        server.diagramLayout = [
          ...server.diagramLayout.filter(
            (p) => p.kind !== write.kind || p.lineageId !== write.id
          ),
          { kind: write.kind, lineageId: write.id, ...write.spot },
        ];
      }
      return Response.json({ ok: true });
    }
    if (url.endsWith("/planning-diagram")) {
      const saved: unknown = JSON.parse(String(init?.body));
      const document =
        typeof saved === "object" && saved !== null && "document" in saved
          ? saved.document
          : null;
      server.document = isPlanningDocument(document) ? document : null;
      server.rev += 1;
      return Response.json({ ok: true, rev: server.rev });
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

function openPage(
  videos: VideosByLesson,
  diagram: SavedPlanningDocument = { document: null, rev: 0 },
  diagramLayout: SavedLayoutRow[] = []
) {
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
              diagram={diagram}
              diagramLayout={diagramLayout}
              revalidate={() => {
                revalidations += 1;
              }}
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

const onCanvas = () => {
  const element = document.querySelector(".tl-container");
  if (!element) throw new Error("no canvas");
  return page.elementLocator(element);
};

async function dropLessonOnCanvas() {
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
    .element(onCanvas().getByText("Synthetic Lesson", { exact: true }))
    .toBeInTheDocument();
}

const lessonBox = async () => {
  const title = onCanvas().getByText("Synthetic Lesson", { exact: true });
  await expect.element(title).toBeInTheDocument();
  const element = title.element().closest(".tl-shape");
  if (!element) throw new Error("no Lesson box");
  return page.elementLocator(element);
};

const dialog = () => page.getByRole("dialog");

it("Add Video creates a Video in the Lesson, listed in its box and still there after a reload", async () => {
  openPage({ [LESSON]: [] });
  await dropLessonOnCanvas();

  await (await lessonBox()).getByRole("button", { name: "Add Video" }).click();
  const name = dialog().getByRole("textbox", { name: "Video name" });
  await expect.element(name).toHaveValue("Problem");
  await userEvent.click(dialog().getByRole("button", { name: "Add Video" }));

  await expect.element(dialog()).not.toBeInTheDocument();
  await expect
    .element((await lessonBox()).getByRole("listitem"))
    .toHaveTextContent(/^Problem$/);
  expect(server.videos).toEqual([{ id: "video-1", title: "Problem" }]);
  expect(revalidations).toBeGreaterThan(0);

  cleanup();
  await expect
    .poll(() => server.diagramLayout.map((p) => p.lineageId))
    .toContain(LESSON);
  openPage(
    { [LESSON]: server.videos },
    { document: server.document, rev: server.rev },
    server.diagramLayout
  );

  await expect
    .element((await lessonBox()).getByRole("listitem"))
    .toHaveTextContent(/^Problem$/);
});

it("says why, and stays open, when the Lesson already has a Video by that title", async () => {
  server.videos.push({ id: "video-0", title: "Problem" });
  openPage({ [LESSON]: [{ id: "video-0", title: "Problem" }] });
  await dropLessonOnCanvas();

  await (await lessonBox()).getByRole("button", { name: "Add Video" }).click();
  const name = dialog().getByRole("textbox", { name: "Video name" });
  await expect.element(name).toHaveValue("Solution");
  await userEvent.clear(name);
  await userEvent.type(name, "Problem{Enter}");

  await expect
    .element(page.getByText('A Video titled "Problem" already exists'))
    .toBeVisible();
  await expect.element(dialog()).toBeInTheDocument();
  expect(server.videos).toHaveLength(1);
});
