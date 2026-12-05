import { afterAll, expect, it } from "vitest";
import { render } from "vitest-browser-react/pure";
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
  goals: [
    {
      id: "a",
      sectionId: "section-1",
      title: "Read a synthetic annotation",
      priority: 2,
    },
    {
      id: "b",
      sectionId: "section-1",
      title: "Write a synthetic generic",
      priority: 2,
    },
  ],
  dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
};

const STORE_KEY = "planning-diagram:course-1:store";
const PROTOTYPE_STORE = JSON.stringify({
  revision: 3,
  writer: "an-old-tab",
  snapshot: {
    state: { ...seed, dependencies: [] },
    deleted: [],
  },
});

afterAll(() => removeStoredByPrefix([STORE_KEY]));

it("leaves the browser's prototype dependencies untouched when it loads", async () => {
  writeStored(STORE_KEY, PROTOTYPE_STORE);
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
              draft={{ id: "version-1", maxSectionOrder: 1 }}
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

  await expect.element(page.getByText(/1 dependency/)).toBeInTheDocument();
  expect(readStored(STORE_KEY)).toBe(PROTOTYPE_STORE);
});
