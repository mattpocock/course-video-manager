import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "vitest-browser-react/pure";
import { page } from "@vitest/browser/context";
import { createMemoryRouter, RouterProvider } from "react-router";
import type { PlanningSeed } from "@/packages/planning-diagram/store";
import type { SavedPlanningDocument } from "@/packages/planning-diagram/document-store";
import {
  readStored,
  removeStoredByPrefix,
  writeStored,
} from "@/hooks/use-local-storage";
import { PlanningDiagramPage } from "./planning-diagram-page";
import { readPrototypeData } from "./prototype-import";
import SHARED_STORE from "./prototype-fixtures/shared-store.json?raw";
import CANVAS from "./prototype-fixtures/canvas.json?raw";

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
  sections: [
    { id: S1, title: "Synthetic Section One" },
    { id: S2, title: "Synthetic Section Two" },
  ],
  goals: [
    { id: A, sectionId: S1, title: "Read a synthetic annotation", priority: 1 },
    { id: B, sectionId: S1, title: "Write a synthetic generic", priority: 2 },
    { id: C, sectionId: S2, title: "Infer a synthetic return", priority: 3 },
    { id: E, sectionId: S2, title: "Match a synthetic template", priority: 2 },
  ],
  dependencies: [
    { prerequisiteId: A, dependentId: B },
    { prerequisiteId: C, dependentId: E },
  ],
};

const parsedCanvas = readPrototypeData({
  store: null,
  canvas: CANVAS,
})?.document;

const ACTION = "Save this browser's diagram to the database";

let imports: unknown[] = [];
let importAnswer: { status: number; body: unknown } = {
  status: 200,
  body: { ok: true, rev: 1, refusedLoops: [], notImported: [] },
};

beforeEach(async () => {
  await page.viewport(1440, 900);
  imports = [];
  importAnswer = {
    status: 200,
    body: { ok: true, rev: 1, refusedLoops: [], notImported: [] },
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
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
              draft={{ id: "version-1", maxSectionOrder: 2 }}
              diagram={diagram}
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

function holdPrototypeData() {
  writeStored(STORE_KEY, SHARED_STORE);
  writeStored(CANVAS_KEY, CANVAS);
}

const dialog = () => page.getByRole("dialog");

describe("Save this browser's diagram to the database", () => {
  it("lists, by goal title, what it would add, remove and skip, and the layout", async () => {
    holdPrototypeData();
    openPage({ document: null, rev: 0 });

    await page.getByRole("button", { name: ACTION }).click();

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
        "Infer a synthetic return → A prototype-only synthetic goal"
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
    holdPrototypeData();
    openPage({
      document: { schema: parsedCanvas?.schema, store: {} },
      rev: 3,
    });

    await page.getByRole("button", { name: ACTION }).click();

    await expect
      .element(
        dialog().getByText(
          /a layout is already saved in the database.*this browser's would replace it/i
        )
      )
      .toBeInTheDocument();
  });

  it("Confirm sends one import, clears this browser's prototype data and stops offering it", async () => {
    holdPrototypeData();
    openPage({ document: null, rev: 0 });

    await page.getByRole("button", { name: ACTION }).click();
    await dialog()
      .getByRole("button", { name: "Save to the database" })
      .click();

    await expect
      .element(page.getByRole("button", { name: ACTION }))
      .not.toBeInTheDocument();
    expect(imports).toEqual([
      {
        add: [{ prerequisiteId: B, dependentId: C }],
        remove: [{ prerequisiteId: C, dependentId: E }],
        document: parsedCanvas,
        rev: 0,
      },
    ]);
    expect(readStored(STORE_KEY)).toBeNull();
    expect(readStored(CANVAS_KEY)).toBeNull();
  });

  it("Cancel writes nothing and keeps offering it", async () => {
    holdPrototypeData();
    openPage();

    await page.getByRole("button", { name: ACTION }).click();
    await dialog().getByRole("button", { name: "Cancel" }).click();

    await expect.element(dialog()).not.toBeInTheDocument();
    expect(imports).toEqual([]);
    expect(readStored(STORE_KEY)).toBe(SHARED_STORE);
    expect(readStored(CANVAS_KEY)).toBe(CANVAS);
    await expect
      .element(page.getByRole("button", { name: ACTION }))
      .toBeInTheDocument();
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
    holdPrototypeData();
    openPage();

    await page.getByRole("button", { name: ACTION }).click();
    await dialog()
      .getByRole("button", { name: "Save to the database" })
      .click();

    await expect.element(dialog()).not.toBeInTheDocument();
    expect(imports).toHaveLength(1);
    expect(readStored(STORE_KEY)).toBe(SHARED_STORE);
    expect(readStored(CANVAS_KEY)).toBe(CANVAS);
  });

  it("isn't offered when this browser holds no prototype data", async () => {
    openPage();

    await expect.element(page.getByText(/2 dependencies/)).toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: ACTION }))
      .not.toBeInTheDocument();
  });
});
