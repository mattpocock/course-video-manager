import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "vitest-browser-react/pure";
import { page, userEvent } from "@vitest/browser/context";
import { createMemoryRouter, RouterProvider } from "react-router";
import type { PlanningSeed } from "@/packages/planning-diagram/store";
import type { SavedPlanningDocument } from "@/packages/planning-diagram/document-store";
import {
  readStored,
  removeStoredByPrefix,
  writeStored,
} from "@/hooks/use-local-storage";
import { PlanningDiagramPage } from "./planning-diagram-page";
import { readLegacyData } from "./legacy-import";
import SHARED_STORE from "./legacy-fixtures/shared-store.json?raw";
import CANVAS from "./legacy-fixtures/canvas.json?raw";

const COURSE = "7f3c2a10-5b4e-4c1d-9a8f-2e6d1b0c9a71";
const STORE_KEY = `planning-diagram:${COURSE}:store`;
const CANVAS_KEY = `planning-diagram:${COURSE}:canvas`;
const S1 = "0a1b2c3d-1111-4aaa-8bbb-000000000001";
const S2 = "0a1b2c3d-1111-4aaa-8bbb-000000000002";
const A = "5e0f9a8b-2222-4ccc-9ddd-00000000000a";
const B = "5e0f9a8b-2222-4ccc-9ddd-00000000000b";
const C = "5e0f9a8b-2222-4ccc-9ddd-00000000000c";
const E = "5e0f9a8b-2222-4ccc-9ddd-00000000000e";

const seed: PlanningSeed = {
  lessons: [],
  sections: [
    { id: S1, title: "Synthetic Section One" },
    { id: S2, title: "Synthetic Section Two" },
  ],
  goals: [
    {
      id: A,
      lessonId: `${S1}-lesson`,
      sectionId: S1,
      title: "Read a synthetic annotation",
      priority: 1,
    },
    {
      id: B,
      lessonId: `${S1}-lesson`,
      sectionId: S1,
      title: "Write a synthetic generic",
      priority: 2,
    },
    {
      id: C,
      lessonId: `${S2}-lesson`,
      sectionId: S2,
      title: "Infer a synthetic return",
      priority: 3,
    },
    {
      id: E,
      lessonId: `${S2}-lesson`,
      sectionId: S2,
      title: "Match a synthetic template",
      priority: 2,
    },
  ],
  dependencies: [
    { prerequisiteId: A, dependentId: B },
    { prerequisiteId: C, dependentId: E },
  ],
};

const parsedCanvas = readLegacyData({
  store: null,
  canvas: CANVAS,
})?.document;

const ACTION = "Save this browser's diagram to the database";

let imports: unknown[] = [];
let placementWrites: unknown[] = [];
let importAnswer: { status: number; body: unknown } = {
  status: 200,
  body: { ok: true, rev: 1, refusedLoops: [], notImported: [] },
};

beforeEach(async () => {
  await page.viewport(1440, 900);
  imports = [];
  placementWrites = [];
  importAnswer = {
    status: 200,
    body: { ok: true, rev: 1, refusedLoops: [], notImported: [] },
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/planning-placements")) {
      placementWrites.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: true });
    }
    if (url.endsWith("/planning-import")) {
      imports.push(JSON.parse(String(init?.body)));
      return Response.json(importAnswer.body, { status: importAnswer.status });
    }
    return Response.json(
      { ok: false, refused: "not in this test" },
      {
        status: 409,
      }
    );
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  removeStoredByPrefix([STORE_KEY, CANVAS_KEY]);
});

function openPage(diagram: SavedPlanningDocument = { document: null, rev: 0 }) {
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
              courseId={COURSE}
              courseName="Synthetic course"
              seed={seed}
              videos={{}}
              draft={{
                id: "version-1",
                maxSectionOrder: 2,
                sectionRevs: {},
                lessonRevs: {},
              }}
              diagram={diagram}
              placements={[]}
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

function holdLegacyData() {
  writeStored(STORE_KEY, SHARED_STORE);
  writeStored(CANVAS_KEY, CANVAS);
}

const dialog = () => page.getByRole("dialog");

const importOption = () => page.getByRole("option", { name: ACTION });

async function openPalette() {
  const canvas = () => document.querySelector<HTMLElement>(".tl-container");
  await expect.poll(canvas).toBeTruthy();
  canvas()?.focus();
  await userEvent.keyboard("{Control>}k{/Control}");
}

async function chooseImport() {
  await openPalette();
  await importOption().click();
}

async function expectOffered(offered: boolean) {
  await openPalette();
  if (offered) await expect.element(importOption()).toBeInTheDocument();
  else await expect.element(importOption()).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
}

const shapeTypes = (document: unknown): unknown[] => {
  const store = isObject(document) ? document["store"] : undefined;
  return isObject(store)
    ? Object.values(store).flatMap((record) =>
        isObject(record) && record["typeName"] === "shape"
          ? [record["type"]]
          : []
      )
    : [];
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

describe("Save this browser's diagram to the database", () => {
  it("lists, by goal title, what it would add, remove and skip, and the layout", async () => {
    holdLegacyData();
    openPage({ document: null, rev: 0 });

    await chooseImport();

    const shown = dialog();
    await expect
      .element(shown.getByRole("list", { name: "To be added" }))
      .toHaveTextContent(
        "Write a synthetic generic → Infer a synthetic return"
      );
    await expect
      .element(shown.getByRole("list", { name: "To be removed" }))
      .toHaveTextContent(
        "Infer a synthetic return → Match a synthetic template"
      );
    const skipped = shown.getByRole("list", { name: "Skipped" });
    await expect
      .element(skipped)
      .toHaveTextContent(
        "Infer a synthetic return → A browser-only synthetic goal"
      );
    await expect
      .element(skipped)
      .toHaveTextContent(
        "Narrow a synthetic union → Read a synthetic annotation"
      );
    await expect
      .element(shown.getByText(/no layout is saved in the database yet/i))
      .toBeInTheDocument();
    expect(shown.element().textContent).not.toContain(A);
  });

  it("says this browser's layout would replace the one already saved", async () => {
    holdLegacyData();
    openPage({
      document: { schema: parsedCanvas?.schema, store: {} },
      rev: 3,
    });

    await chooseImport();

    await expect
      .element(
        dialog().getByText(
          /a layout is already saved in the database.*this browser's would replace it/i
        )
      )
      .toBeInTheDocument();
  });

  it("Confirm sends one import of the Scribbles alone, saves each box as a Placement, clears this browser's legacy data and stops offering it", async () => {
    holdLegacyData();
    openPage({ document: null, rev: 0 });

    await chooseImport();
    await dialog()
      .getByRole("button", { name: "Save to the database" })
      .click();

    await expect.element(dialog()).not.toBeInTheDocument();
    await expectOffered(false);
    expect(imports).toMatchObject([
      {
        add: [{ prerequisiteId: B, dependentId: C }],
        remove: [{ prerequisiteId: C, dependentId: E }],
        rev: 0,
      },
    ]);
    const sent = JSON.stringify(imports);
    const [sentImport] = imports;
    const sentTypes = shapeTypes(
      isObject(sentImport) ? sentImport["document"] : null
    );
    expect(sentTypes).toContain("note");
    expect(sentTypes).not.toContain("cvm-learning-goal");
    expect(sentTypes).not.toContain("cvm-lesson");
    expect(sent).toContain("shape:note-1");
    expect(sent).toContain("shape:free-1");
    await expect.poll(() => placementWrites.length).toBeGreaterThan(0);
    expect(placementWrites).toContainEqual({
      type: "place",
      kind: "goal",
      id: A,
      spot: { x: 0, y: 0, w: 260, h: 112 },
    });
    expect(readStored(STORE_KEY)).toBeNull();
    expect(readStored(CANVAS_KEY)).toBeNull();
  });

  it("Cancel writes nothing and keeps offering it", async () => {
    holdLegacyData();
    openPage();

    await chooseImport();
    await dialog().getByRole("button", { name: "Cancel" }).click();

    await expect.element(dialog()).not.toBeInTheDocument();
    expect(imports).toEqual([]);
    expect(readStored(STORE_KEY)).toBe(SHARED_STORE);
    expect(readStored(CANVAS_KEY)).toBe(CANVAS);
    await expectOffered(true);
  });

  it("keeps this browser's data when the layout was a Stale Write", async () => {
    importAnswer = {
      status: 409,
      body: {
        ok: false,
        refused:
          "This Planning Diagram changed elsewhere. Reload to see the latest.",
      },
    };
    holdLegacyData();
    openPage();

    await chooseImport();
    await dialog()
      .getByRole("button", { name: "Save to the database" })
      .click();

    await expect.element(dialog()).not.toBeInTheDocument();
    expect(imports).toHaveLength(1);
    expect(readStored(STORE_KEY)).toBe(SHARED_STORE);
    expect(readStored(CANVAS_KEY)).toBe(CANVAS);
  });

  it("is offered in the command palette only, never as a header button", async () => {
    holdLegacyData();
    openPage();

    await expect
      .element(page.getByRole("heading", { name: "Planning diagram" }))
      .toBeInTheDocument();
    expect(document.body.textContent).not.toContain(ACTION);
    await expectOffered(true);
  });

  it("isn't offered when this browser holds no legacy data", async () => {
    openPage();

    await expectOffered(false);
  });
});
