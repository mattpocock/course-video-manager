import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "vitest-browser-react/pure";
import { page, userEvent } from "@vitest/browser/context";
import {
  createMemoryRouter,
  RouterProvider,
  useFetcher,
  useParams,
  useSearchParams,
} from "react-router";
import type {
  BranchBar as BranchBarData,
  VideoBranchBarOption,
} from "@cvm/core/services/branch-bar";
import { createHttpClipService } from "@/services/clip-service";
import { planningGoalDatabase } from "@/features/planning-diagram/planning-goal-database";
import { PlanningDiagramPage } from "@/features/planning-diagram/planning-diagram-page";
import { BranchBar } from "./branch-bar";
import { branchParamOf } from "./branch-param";
import { after } from "@/packages/clock";

const COURSE = "course-1";
const OPTIONS = [
  { param: null, label: "main · Draft" },
  { param: "main", label: "main" },
  { param: "rework", label: "rework" },
] as const;

const VIDEO_ON: Record<string, string | null> = {
  "": "video-on-main-draft",
  main: null,
  rework: "video-on-rework",
};

let uncommitted: Record<string, number> = {};
let sent: string[] = [];

const barOf = (param: string | null, video: boolean) => {
  const readOnly = param === "main";
  const bar: BranchBarData = {
    courseId: COURSE,
    courseName: "Tiny Course",
    param,
    branch: param ?? "main",
    readOnly,
    uncommittedChanges: readOnly ? null : (uncommitted[param ?? ""] ?? 0),
    options: OPTIONS.map((o) => ({
      ...o,
      current: o.param === param,
      ...(video ? { videoId: VIDEO_ON[o.param ?? ""] ?? null } : {}),
    })) satisfies (BranchBarData["options"][number] | VideoBranchBarOption)[],
  };
  return bar;
};

const BRANCH_OF_VIDEO: Record<string, string | null> = {
  "video-on-rework": "rework",
  "video-on-main-draft": null,
};

const raise = (param: string | null) => {
  uncommitted[param ?? ""] = (uncommitted[param ?? ""] ?? 0) + 1;
};

beforeEach(async () => {
  await page.viewport(1280, 800);
  uncommitted = {};
  sent = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    sent.push(`${init?.method ?? "GET"} ${url.pathname}${url.search}`);
    const video = /^\/api\/videos\/([^/]+)\/branch-bar$/.exec(url.pathname);
    if (video) {
      return Response.json(
        barOf(BRANCH_OF_VIDEO[video[1] ?? ""] ?? null, true)
      );
    }
    if (url.pathname === `/api/courses/${COURSE}/branch-bar`) {
      return Response.json(barOf(branchParamOf(url), false));
    }
    if (url.pathname === "/api/clip-service") {
      raise("rework");
      return Response.json(null);
    }
    if (url.pathname.endsWith("/planning-goals")) {
      raise(branchParamOf(url));
      return Response.json({ ok: true });
    }
    return Response.json({ ok: true });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const bar = () => page.getByRole("region", { name: "Branch Bar" });
const count = () => bar().getByLabelText("Uncommitted changes");

function CoursePage() {
  const { courseId = "" } = useParams();
  const [search] = useSearchParams();
  const param = search.get("branch");
  const fetcher = useFetcher();
  return (
    <>
      <BranchBar address={{ kind: "course", courseId, param }} />
      <h1>Course page</h1>
      <button
        onClick={() =>
          void fetcher.submit(
            { title: "renamed" },
            {
              method: "post",
              action: `/api/course-editor${param ? `?branch=${param}` : ""}`,
              encType: "application/json",
            }
          )
        }
      >
        Rename the Lesson
      </button>
    </>
  );
}

function VideoEditorPage() {
  const { videoId = "" } = useParams();
  return (
    <>
      <BranchBar address={{ kind: "video", videoId }} />
      <h1>Video Editor {videoId}</h1>
      <button
        onClick={() =>
          void createHttpClipService().updateClipText("clip-1", "new words")
        }
      >
        Edit a Clip's words
      </button>
    </>
  );
}

function open(
  path: string,
  extra: Parameters<typeof createMemoryRouter>[0] = []
) {
  const router = createMemoryRouter(
    [
      { path: "/courses/:courseId", Component: CoursePage },
      { path: "/videos/:videoId/edit", Component: VideoEditorPage },
      {
        path: "/api/course-editor",
        action: async ({ request }) => {
          await new Promise((resolve) => after(20, () => resolve(null)));
          raise(branchParamOf(request.url));
          return { ok: true };
        },
      },
      ...extra,
    ],
    { initialEntries: [path] }
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe("the Branch Bar on each page that edits a Course", () => {
  it("the course page: shows the Branch and its count, and an edit raises it", async () => {
    open(`/courses/${COURSE}?branch=rework`);
    await expect
      .element(bar().getByLabelText("Branch"))
      .toHaveTextContent("rework");
    await expect.element(count()).toHaveTextContent("0 uncommitted changes");

    await userEvent.click(
      page.getByRole("button", { name: "Rename the Lesson" })
    );

    await expect.element(count()).toHaveTextContent("1 uncommitted change");
  });

  it("the Video Editor: reads the Branch from the Video, and a Clip edit raises the count", async () => {
    open("/videos/video-on-rework/edit");
    await expect
      .element(bar().getByLabelText("Branch"))
      .toHaveTextContent("rework");
    await expect.element(count()).toHaveTextContent("0 uncommitted changes");

    await userEvent.click(
      page.getByRole("button", { name: "Edit a Clip's words" })
    );

    await expect.element(count()).toHaveTextContent("1 uncommitted change");
  });

  it("the teleprompter: has no switcher, and hears an edit made in the editor's window", async () => {
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            {
              path: "/teleprompter",
              element: (
                <BranchBar
                  address={{ kind: "video", videoId: "video-on-rework" }}
                  switcher={false}
                />
              ),
            },
          ],
          { initialEntries: ["/teleprompter"] }
        )}
      />
    );
    await expect.element(count()).toHaveTextContent("0 uncommitted changes");
    expect(
      page.getByRole("button", { name: "Switch Branch" }).elements()
    ).toHaveLength(0);

    raise("rework");
    const editorWindow = new BroadcastChannel("cvm-branch-writes");
    editorWindow.postMessage("write");
    editorWindow.close();

    await expect.element(count()).toHaveTextContent("1 uncommitted change");
  });

  it("the Diagram: shows the Branch, and a goal write lands on it and raises the count", async () => {
    open(`/courses/${COURSE}/planning?branch=rework`, [
      {
        id: "root",
        path: "/courses/:courseId/planning",
        HydrateFallback: () => null,
        loader: () => ({ tldrawLicenseKey: undefined }),
        element: (
          <div style={{ position: "fixed", inset: 0 }}>
            <PlanningDiagramPage
              courseId={COURSE}
              courseName="Tiny Course"
              seed={{ sections: [], lessons: [], goals: [], dependencies: [] }}
              videos={{}}
              draft={null}
              diagram={{ document: null, rev: 0 }}
              diagramLayout={[]}
              revalidate={() => {}}
              branchParam="rework"
            />
          </div>
        ),
      },
    ]);
    await expect
      .element(bar().getByLabelText("Branch"))
      .toHaveTextContent("rework");
    await expect.element(count()).toHaveTextContent("0 uncommitted changes");

    await planningGoalDatabase(COURSE, () => null, "rework").write({
      type: "rename",
      goalId: "goal-1",
      title: "Read a synthetic annotation",
    });

    expect(sent).toContain(
      `POST /api/courses/${COURSE}/planning-goals?branch=rework`
    );
    await expect.element(count()).toHaveTextContent("1 uncommitted change");
  });
});

describe("main", () => {
  it("branch=main is read-only, in a colour no Branch has", async () => {
    open(`/courses/${COURSE}?branch=rework`);
    await expect.element(count()).toBeVisible();
    const branchColour = getComputedStyle(bar().element()).backgroundColor;
    cleanup();

    open(`/courses/${COURSE}?branch=main`);
    await expect.element(bar()).toHaveTextContent("Read-only");
    expect(count().elements()).toHaveLength(0);
    expect(getComputedStyle(bar().element()).backgroundColor).not.toBe(
      branchColour
    );
  });
});

describe("the switcher", () => {
  it("keeps the Video by Lineage, and goes to the course page where the Branch has none", async () => {
    const router = open("/videos/video-on-rework/edit");
    await expect.element(count()).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Switch Branch" }));
    await userEvent.click(page.getByRole("menuitem", { name: "main · Draft" }));

    await expect
      .element(
        page.getByRole("heading", { name: "Video Editor video-on-main-draft" })
      )
      .toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Switch Branch" }));
    await userEvent.click(page.getByRole("menuitem", { name: /^main$/ }));

    await expect
      .element(page.getByRole("heading", { name: "Course page" }))
      .toBeVisible();
    expect(router.state.location.search).toBe("?branch=main");
  });

  it("keeps a Course page's path and swaps its Branch", async () => {
    const router = open(`/courses/${COURSE}?branch=rework`);
    await expect.element(count()).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Switch Branch" }));
    await userEvent.click(page.getByRole("menuitem", { name: "main · Draft" }));

    await expect
      .element(bar().getByLabelText("Branch"))
      .toHaveTextContent("main");
    expect(router.state.location.pathname).toBe(`/courses/${COURSE}`);
    expect(router.state.location.search).toBe("");
  });

  it("opens the Course's Branches page", async () => {
    open("/videos/video-on-rework/edit", [
      {
        path: "/courses/:courseId/branches",
        element: <h1>Branches of {COURSE}</h1>,
      },
    ]);
    await expect.element(count()).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Switch Branch" }));
    await userEvent.click(
      page.getByRole("menuitem", { name: "Manage Branches" })
    );

    await expect
      .element(page.getByRole("heading", { name: `Branches of ${COURSE}` }))
      .toBeVisible();
  });
});
