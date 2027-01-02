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
let ahead: Record<string, number> = {};
let changeRequests: Record<string, BranchBarData["changeRequest"]> = {};
let sent: string[] = [];
let forms: Record<string, string>[] = [];
let renamable = true;
let renamedVideo: string | null = null;

const barOf = (param: string | null, video: boolean) => {
  const readOnly = param === "main";
  const bar: BranchBarData = {
    courseId: COURSE,
    courseName: "Tiny Course",
    param,
    branch: param ?? "main",
    readOnly,
    head: readOnly
      ? { shortId: "1a2b3c4", summary: "v1.0.0" }
      : { shortId: "9f8e7d6", summary: "Tighten the intro" },
    uncommittedChanges: readOnly ? null : (uncommitted[param ?? ""] ?? 0),
    commitsAhead: readOnly ? null : (ahead[param ?? ""] ?? 0),
    changeRequest: readOnly ? null : (changeRequests[param ?? ""] ?? null),
    canRename: !readOnly && renamable,
    canCommit: false,
    uncommitted: [],
    unresolvedConflicts: readOnly ? null : 0,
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
  ahead = {};
  changeRequests = {};
  sent = [];
  forms = [];
  renamable = true;
  renamedVideo = null;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    sent.push(`${init?.method ?? "GET"} ${url.pathname}${url.search}`);
    const video = /^\/api\/videos\/([^/]+)\/branch-bar$/.exec(url.pathname);
    if (video) {
      const onBranch = BRANCH_OF_VIDEO[video[1] ?? ""] ?? null;
      return Response.json(
        barOf(
          onBranch === "rework" ? (renamedVideo ?? onBranch) : onBranch,
          true
        )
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
      {
        path: "/courses/:courseId/branches",
        action: async ({ request }) => {
          const form = Object.fromEntries(
            [...(await request.formData())].map(([k, v]) => [k, String(v)])
          );
          forms.push(form);
          if (form.intent === "rename") {
            if (form.newName === "main") {
              return {
                error:
                  '"main" is reserved for the Main Branch; name your Branch something else.',
              };
            }
            if (form.newName === "fix-typos") {
              return {
                error:
                  'Course course-1 already has an open Branch named "fix-typos".',
              };
            }
            renamedVideo = form.newName ?? null;
            return { error: null };
          }
          if ((form.title ?? "") === "") {
            return { error: "A Change Request needs a title." };
          }
          changeRequests[form.name ?? ""] = {
            id: "cr-1",
            title: form.title ?? "",
            state: "open",
          };
          return { error: null };
        },
      },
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

describe("the head Commit", () => {
  it("shows the Branch's head Commit by its short id, with its summary on hover", async () => {
    open(`/courses/${COURSE}?branch=rework`);
    const head = bar().getByLabelText("Head Commit");
    await expect.element(head).toHaveTextContent("9f8e7d6");
    await expect
      .element(head)
      .toHaveAttribute("title", "9f8e7d6 Tighten the intro");
    cleanup();

    open(`/courses/${COURSE}?branch=main`);
    await expect
      .element(bar().getByLabelText("Head Commit"))
      .toHaveTextContent("1a2b3c4");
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

describe("the Change Request", () => {
  it("is offered once the Branch has Commits ahead, and opening one links the bar to it", async () => {
    ahead = { rework: 2 };
    const router = open(`/courses/${COURSE}?branch=rework`);
    await expect
      .element(bar().getByLabelText("Commits ahead of main"))
      .toHaveTextContent("2 Commits ahead");

    await userEvent.click(
      bar().getByRole("button", { name: "Open Change Request" })
    );
    const dialog = page.getByRole("dialog");
    await expect
      .element(dialog.getByRole("heading"))
      .toHaveTextContent('Open a Change Request for "rework"');
    await expect.element(dialog).toHaveTextContent("2 Commits");
    await userEvent.fill(dialog.getByLabelText("Title"), "Rework the intro");
    await userEvent.fill(dialog.getByLabelText("Description"), "Tighter.");
    await userEvent.click(dialog.getByRole("button", { name: "Open" }));

    await expect
      .element(bar().getByRole("link", { name: /Rework the intro/ }))
      .toHaveAttribute("href", `/courses/${COURSE}/change-requests/cr-1`);
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(forms).toEqual([
      {
        intent: "open-change-request",
        name: "rework",
        title: "Rework the intro",
        description: "Tighter.",
      },
    ]);
    expect(router.state.location.pathname).toBe(`/courses/${COURSE}`);
  });

  it("Ctrl+Enter in the Description opens it, as Open does; plain Enter adds a line", async () => {
    ahead = { rework: 1 };
    open(`/courses/${COURSE}?branch=rework`);
    await userEvent.click(
      bar().getByRole("button", { name: "Open Change Request" })
    );
    const dialog = page.getByRole("dialog");
    await expect
      .element(dialog.getByRole("button", { name: "Open" }))
      .toHaveAttribute("title", "Open (Ctrl+Enter)");
    await userEvent.fill(dialog.getByLabelText("Title"), "Rework the intro");
    await userEvent.click(dialog.getByLabelText("Description"));
    await userEvent.keyboard("Tighter.{Enter}Shorter.");
    expect(forms).toEqual([]);
    await userEvent.keyboard("{Meta>}{Enter}{/Meta}");

    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(forms).toEqual([
      {
        intent: "open-change-request",
        name: "rework",
        title: "Rework the intro",
        description: "Tighter.\nShorter.",
      },
    ]);
  });

  it("shows a refusal in the dialog", async () => {
    ahead = { rework: 1 };
    open(`/courses/${COURSE}?branch=rework`);
    await userEvent.click(
      bar().getByRole("button", { name: "Open Change Request" })
    );
    const dialog = page.getByRole("dialog");
    await userEvent.click(dialog.getByRole("button", { name: "Open" }));
    await expect
      .element(dialog.getByRole("alert"))
      .toHaveTextContent("needs a title");
  });

  it("warns that uncommitted changes aren't in it", async () => {
    ahead = { rework: 2 };
    uncommitted = { rework: 1 };
    open(`/courses/${COURSE}?branch=rework`);
    await userEvent.click(
      bar().getByRole("button", { name: "Open Change Request" })
    );
    await expect
      .element(page.getByRole("dialog"))
      .toHaveTextContent(
        "1 uncommitted change isn't in this Change Request. Commit it first, or it stays on the Branch."
      );
  });

  it("isn't offered with nothing ahead of main, nor on main", async () => {
    open(`/courses/${COURSE}?branch=rework`);
    await expect.element(count()).toBeVisible();
    expect(
      bar().getByRole("button", { name: "Open Change Request" }).elements()
    ).toHaveLength(0);
    expect(
      bar().getByLabelText("Commits ahead of main").elements()
    ).toHaveLength(0);
    cleanup();

    open(`/courses/${COURSE}?branch=main`);
    await expect.element(bar()).toHaveTextContent("Read-only");
    expect(
      bar().getByRole("button", { name: "Open Change Request" }).elements()
    ).toHaveLength(0);
  });

  it("once open, the bar links to it in place of the Commits-ahead count", async () => {
    ahead = { rework: 2 };
    changeRequests = {
      rework: { id: "cr-7", title: "Shorter intro", state: "open" },
    };
    open("/videos/video-on-rework/edit");
    const link = bar().getByRole("link", { name: /Shorter intro/ });
    await expect
      .element(link)
      .toHaveAttribute("href", `/courses/${COURSE}/change-requests/cr-7`);
    await expect.element(link).toHaveTextContent("open");
    expect(
      bar().getByRole("button", { name: "Open Change Request" }).elements()
    ).toHaveLength(0);
    expect(
      bar().getByLabelText("Commits ahead of main").elements()
    ).toHaveLength(0);
  });
});

describe("renaming the Branch", () => {
  const name = () => bar().getByLabelText("Branch");
  const input = () => bar().getByRole("textbox", { name: "Branch name" });

  it("renames inline on the Branch name with Enter, and moves the page to the new name", async () => {
    const router = open(`/courses/${COURSE}?branch=rework`);
    await userEvent.click(bar().getByRole("button", { name: "Rename Branch" }));
    await expect.element(input()).toHaveValue("rework");
    await expect.element(input()).toHaveFocus();
    await userEvent.fill(input(), "rework-v2");
    await userEvent.keyboard("{Enter}");

    await expect.element(name()).toHaveTextContent("rework-v2");
    expect(router.state.location.search).toBe("?branch=rework-v2");
    expect(forms).toEqual([
      { intent: "rename", name: "rework", newName: "rework-v2" },
    ]);
  });

  it("Esc cancels, sending nothing", async () => {
    open(`/courses/${COURSE}?branch=rework`);
    await userEvent.click(bar().getByRole("button", { name: "Rename Branch" }));
    await userEvent.fill(input(), "something-else");
    await userEvent.keyboard("{Escape}");

    await expect.element(name()).toHaveTextContent("rework");
    expect(input().elements()).toHaveLength(0);
    expect(forms).toEqual([]);
  });

  it("shows a refusal under the name and keeps editing", async () => {
    open(`/courses/${COURSE}?branch=rework`);
    await userEvent.click(bar().getByRole("button", { name: "Rename Branch" }));
    await userEvent.fill(input(), "fix-typos");
    await userEvent.keyboard("{Enter}");

    await expect
      .element(bar().getByRole("alert"))
      .toHaveTextContent('already has an open Branch named "fix-typos"');
    await expect.element(input()).toHaveValue("fix-typos");
  });

  it("is in the Switch Branch menu too", async () => {
    open(`/courses/${COURSE}?branch=rework`);
    await userEvent.click(page.getByRole("button", { name: "Switch Branch" }));
    await userEvent.click(
      page.getByRole("menuitem", { name: "Rename Branch" })
    );

    await expect.element(input()).toHaveValue("rework");
  });

  it("on the Video Editor, re-reads the bar under the new name", async () => {
    const router = open("/videos/video-on-rework/edit");
    await userEvent.click(bar().getByRole("button", { name: "Rename Branch" }));
    await userEvent.fill(input(), "rework-v2");
    await userEvent.keyboard("{Enter}");

    await expect.element(name()).toHaveTextContent("rework-v2");
    expect(router.state.location.pathname).toBe("/videos/video-on-rework/edit");
  });

  it("isn't offered on main, nor to someone who may not rename the Branch", async () => {
    open(`/courses/${COURSE}?branch=main`);
    await expect.element(bar()).toHaveTextContent("Read-only");
    expect(
      bar().getByRole("button", { name: "Rename Branch" }).elements()
    ).toHaveLength(0);
    cleanup();

    renamable = false;
    open(`/courses/${COURSE}?branch=rework`);
    await expect.element(count()).toBeVisible();
    expect(
      bar().getByRole("button", { name: "Rename Branch" }).elements()
    ).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "Switch Branch" }));
    await expect
      .element(page.getByRole("menuitem", { name: "Manage Branches" }))
      .toBeVisible();
    expect(
      page.getByRole("menuitem", { name: "Rename Branch" }).elements()
    ).toHaveLength(0);
  });
});
