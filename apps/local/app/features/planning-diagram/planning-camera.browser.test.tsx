import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render } from "vitest-browser-react/pure";
import { page } from "@vitest/browser/context";
import {
  createMemoryRouter,
  RouterProvider,
  useLoaderData,
  useRevalidator,
} from "react-router";
import type { PlanningSeed } from "@/packages/planning-diagram/store";
import type {
  PlanningDocument,
  SavedPlanningDocument,
} from "@/packages/planning-diagram/document-store";
import { Schema } from "effect";
import { LayoutWriteSchema } from "./goal-write-schema";
import type {
  LayoutWrite,
  SavedLayoutRow,
} from "@/packages/planning-diagram/diagram-layout-store";
import { delay } from "@/packages/clock";
import { isPlanningDocument } from "@/packages/planning-diagram/document-store";
import { PlanningDiagramPage } from "./planning-diagram-page";

function readSave(body: unknown): { document: PlanningDocument; rev: number } {
  const save: unknown = JSON.parse(String(body));
  if (
    typeof save !== "object" ||
    save === null ||
    !("document" in save) ||
    !isPlanningDocument(save.document) ||
    !("rev" in save) ||
    typeof save.rev !== "number"
  ) {
    throw new Error("not a Planning Diagram save");
  }
  return { document: save.document, rev: save.rev };
}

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
  ],
  dependencies: [],
};

let database: {
  diagram: SavedPlanningDocument;
  diagramLayout: SavedLayoutRow[];
  loads: number;
};

function saveLayoutRow(write: LayoutWrite) {
  if (write.type !== "place") return;
  const lineageId = write.id;
  database.diagramLayout = [
    ...database.diagramLayout.filter(
      (p) => !(p.kind === write.kind && p.lineageId === lineageId)
    ),
    { kind: write.kind, lineageId, ...write.spot },
  ];
}

beforeEach(async () => {
  await page.viewport(1440, 900);
  database = {
    diagram: { document: null, rev: 0 },
    diagramLayout: [],
    loads: 0,
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/diagram-layout")) {
      const body: unknown = JSON.parse(String(init?.body));
      saveLayoutRow(Schema.decodeUnknownSync(LayoutWriteSchema)(body));
      return Response.json({ ok: true });
    }
    if (url.endsWith("/planning-diagram")) {
      const body = readSave(init?.body);
      if (body.rev !== database.diagram.rev) {
        return Response.json({ ok: false, refused: "stale" }, { status: 409 });
      }
      database.diagram = { document: body.document, rev: body.rev + 1 };
      return Response.json({ ok: true, rev: database.diagram.rev });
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

interface PlanningLoad {
  seed: PlanningSeed;
  diagram: SavedPlanningDocument;
  diagramLayout: SavedLayoutRow[];
}

function Planning() {
  const data = useLoaderData<() => PlanningLoad>();
  const { revalidate } = useRevalidator();
  return (
    <div style={{ position: "fixed", inset: 0 }}>
      <PlanningDiagramPage
        courseId="course-1"
        courseName="Synthetic course"
        seed={data.seed}
        videos={{ "lesson-of-section-1": [] }}
        draft={{
          id: "version-1",
          maxSectionOrder: 1,
          sectionRevs: {},
          lessonRevs: {},
        }}
        diagram={data.diagram}
        diagramLayout={data.diagramLayout}
        revalidate={() => void revalidate()}
      />
    </div>
  );
}

function openPage() {
  const load = () => {
    database.loads += 1;
    return structuredClone({
      seed,
      diagram: database.diagram,
      diagramLayout: database.diagramLayout,
    });
  };
  const router = createMemoryRouter(
    [
      {
        id: "root",
        path: "/",
        loader: () => ({ tldrawLicenseKey: undefined }),
        HydrateFallback: () => null,
        children: [
          {
            id: "planning",
            index: true,
            loader: load,
            HydrateFallback: () => null,
            Component: Planning,
          },
        ],
      },
    ],
    {
      hydrationData: {
        loaderData: {
          root: { tldrawLicenseKey: undefined },
          planning: load(),
        },
      },
    }
  );
  render(<RouterProvider router={router} />);
  return router;
}

const canvas = () => {
  const element = document.querySelector(".tl-container");
  if (!element) throw new Error("no canvas");
  return element;
};

const lessonBoxAt = () => {
  const box = page
    .elementLocator(canvas())
    .getByText("Synthetic Lesson", { exact: true })
    .element()
    .closest(".tl-shape");
  if (!box) throw new Error("no Lesson box");
  const { left, top, width } = box.getBoundingClientRect();
  return { left: Math.round(left), top: Math.round(top), width };
};

async function placeTheLesson() {
  const heading = page
    .getByRole("complementary")
    .getByRole("heading", { name: "Synthetic Lesson" });
  await expect.element(heading).toBeInTheDocument();
  const row = heading.element().closest("[draggable=true]");
  if (!row) throw new Error("no Lesson row");
  const dataTransfer = new DataTransfer();
  const { left, top, width, height } = canvas().getBoundingClientRect();
  const at = {
    bubbles: true,
    cancelable: true,
    dataTransfer,
    clientX: left + width / 2,
    clientY: top + height / 2,
  };
  row.dispatchEvent(new DragEvent("dragstart", at));
  canvas().dispatchEvent(new DragEvent("dragover", at));
  canvas().dispatchEvent(new DragEvent("drop", at));
  await expect
    .element(
      page
        .elementLocator(canvas())
        .getByText("Synthetic Lesson", { exact: true })
    )
    .toBeInTheDocument();
}

async function panTheCamera() {
  const before = lessonBoxAt();
  const surface = document.querySelector(".tl-canvas");
  if (!surface) throw new Error("no canvas surface");
  const { left, top } = surface.getBoundingClientRect();
  surface.dispatchEvent(
    new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaX: 120,
      deltaY: 80,
      clientX: left + 50,
      clientY: top + 50,
    })
  );
  await expect.poll(() => lessonBoxAt()).not.toEqual(before);
}

it("keeps the camera where Matt left it when the page reads the database again", async () => {
  const router = openPage();
  await placeTheLesson();
  await expect.poll(() => database.diagram.rev).toBeGreaterThan(0);
  await panTheCamera();
  const where = lessonBoxAt();
  const container = canvas();

  const loads = database.loads;
  await router.revalidate();
  expect(database.loads).toBe(loads + 1);
  await delay(600);

  expect(canvas()).toBe(container);
  expect(lessonBoxAt()).toEqual(where);
});

it("keeps the camera where Matt left it when another copy of the page saved the diagram", async () => {
  const router = openPage();
  await placeTheLesson();
  await expect.poll(() => database.diagram.rev).toBeGreaterThan(0);
  await panTheCamera();
  const where = lessonBoxAt();
  const container = canvas();

  database.diagram = {
    document: database.diagram.document,
    rev: database.diagram.rev + 1,
  };
  await router.revalidate();
  await delay(800);

  expect(canvas()).toBe(container);
  expect(lessonBoxAt()).toEqual(where);
});
