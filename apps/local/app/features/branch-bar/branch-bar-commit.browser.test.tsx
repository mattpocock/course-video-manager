import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "vitest-browser-react/pure";
import { page, userEvent } from "@vitest/browser/context";
import {
  createMemoryRouter,
  RouterProvider,
  useParams,
  useSearchParams,
} from "react-router";
import type { BranchBar as BranchBarData } from "@cvm/core/services/branch-bar";
import { BranchBar } from "./branch-bar";
import { branchParamOf } from "./branch-param";

const COURSE = "course-1";

let uncommitted = 0;
let changeLines: string[] = [];
let conflicts = 0;
let ahead = 0;
let committable = true;
let forms: Record<string, string>[] = [];
let inFlight: Promise<void> | null = null;

const barOf = (param: string | null): BranchBarData => {
  const readOnly = param === null || param === "main";
  return {
    courseId: COURSE,
    courseName: "Tiny Course",
    param,
    branch: param ?? "main",
    readOnly,
    head: null,
    uncommittedChanges: readOnly ? null : uncommitted,
    uncommitted: readOnly ? [] : changeLines,
    unresolvedConflicts: readOnly ? null : conflicts,
    commitsAhead: readOnly ? null : ahead,
    changeRequest: null,
    canRename: false,
    canCommit: !readOnly && committable,
    options: [
      { param: null, label: "main", current: readOnly },
      { param: "rework", label: "rework", current: param === "rework" },
    ],
  };
};

beforeEach(async () => {
  await page.viewport(1280, 800);
  uncommitted = 0;
  changeLines = [];
  conflicts = 0;
  ahead = 0;
  committable = true;
  forms = [];
  inFlight = null;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === `/api/courses/${COURSE}/branch-bar`) {
      return Response.json(barOf(branchParamOf(url)));
    }
    return Response.json({ ok: true });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function CoursePage() {
  const { courseId = "" } = useParams();
  const [search] = useSearchParams();
  return (
    <BranchBar
      address={{ kind: "course", courseId, param: search.get("branch") }}
    />
  );
}

const commitAction = async ({ request }: { request: Request }) => {
  const form = Object.fromEntries(
    [...(await request.formData())].map(([k, v]) => [k, String(v)])
  );
  forms.push(form);
  await inFlight;
  if (form.message?.startsWith("v1.0.0")) {
    return {
      error:
        'Course course-1 already has a Commit named "v1.0.0". Pick another name.',
    };
  }
  ahead += 1;
  uncommitted = 0;
  changeLines = [];
  return { error: null };
};

function open(path: string) {
  const router = createMemoryRouter(
    [
      { path: "/courses/:courseId", Component: CoursePage },
      { path: "/courses/:courseId/branches", action: commitAction },
    ],
    { initialEntries: [path] }
  );
  render(<RouterProvider router={router} />);
  return router;
}

const bar = () => page.getByRole("region", { name: "Branch Bar" });
const count = () => bar().getByLabelText("Uncommitted changes");

describe("Commit from the Branch Bar", () => {
  const commitButton = () => bar().getByRole("button", { name: "Commit" });

  it("is there but disabled with nothing to Commit", async () => {
    open(`/courses/${COURSE}?branch=rework`);
    await expect.element(commitButton()).toBeDisabled();
    await expect
      .element(commitButton())
      .toHaveAttribute(
        "title",
        "Nothing to Commit: the Draft matches the Branch's head"
      );
  });

  it("Commits the uncommitted changes with one Message, whose count moves onto the bar's Commits ahead", async () => {
    uncommitted = 3;
    changeLines = [
      'Lesson "Why TypeScript?" changed: title',
      'Video "intro.mp4" moved',
      'Lesson "Setup" added',
    ];
    const router = open(`/courses/${COURSE}?branch=rework`);
    await expect.element(commitButton()).toBeEnabled();

    await userEvent.click(commitButton());
    const dialog = page.getByRole("dialog");
    await expect
      .element(dialog.getByRole("heading"))
      .toHaveTextContent('Commit "rework"');
    await expect.element(dialog).toHaveTextContent('Video "intro.mp4" moved');
    await userEvent.fill(
      dialog.getByLabelText("Message"),
      "Shorter intro, add Setup lesson\n\nCut the intro to one Video."
    );
    await userEvent.click(
      dialog.getByRole("button", { name: "Commit 3 changes" })
    );

    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(count()).toHaveTextContent("0 uncommitted changes");
    await expect
      .element(bar().getByLabelText("Commits ahead of main"))
      .toHaveTextContent("1 Commit ahead");
    expect(forms).toEqual([
      {
        intent: "commit",
        name: "rework",
        message:
          "Shorter intro, add Setup lesson\n\nCut the intro to one Video.",
      },
    ]);
    expect(router.state.location.search).toBe("?branch=rework");
  });

  it("shows a refusal in the dialog and keeps the Message", async () => {
    uncommitted = 1;
    open(`/courses/${COURSE}?branch=rework`);
    await userEvent.click(commitButton());
    const dialog = page.getByRole("dialog");
    await userEvent.fill(dialog.getByLabelText("Message"), "v1.0.0");
    await userEvent.click(
      dialog.getByRole("button", { name: "Commit 1 change" })
    );
    await expect
      .element(dialog.getByRole("alert"))
      .toHaveTextContent('already has a Commit named "v1.0.0"');
    await expect
      .element(dialog.getByLabelText("Message"))
      .toHaveValue("v1.0.0");
  });

  it("Ctrl+Enter in the Message commits, as the button does; plain Enter adds a line", async () => {
    uncommitted = 2;
    open(`/courses/${COURSE}?branch=rework`);
    await userEvent.click(commitButton());
    const dialog = page.getByRole("dialog");
    await expect
      .element(dialog.getByRole("button", { name: "Commit 2 changes" }))
      .toHaveAttribute("title", "Commit (Ctrl+Enter)");
    await userEvent.click(dialog.getByLabelText("Message"));
    await userEvent.keyboard("Tighter intro{Enter}More.");
    expect(forms).toEqual([]);
    await userEvent.keyboard("{Control>}{Enter}{/Control}");

    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(forms).toEqual([
      { intent: "commit", name: "rework", message: "Tighter intro\nMore." },
    ]);
  });

  it("Cmd+Enter commits too, and once only while the Commit is in flight", async () => {
    uncommitted = 1;
    open(`/courses/${COURSE}?branch=rework`);
    await userEvent.click(commitButton());
    const dialog = page.getByRole("dialog");
    await userEvent.fill(dialog.getByLabelText("Message"), "One change");
    let land = () => {};
    inFlight = new Promise((resolve) => (land = resolve));
    await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
    await expect.poll(() => forms.length).toBe(1);
    await userEvent.keyboard(
      "{Meta>}{Enter}{/Meta}{Control>}{Enter}{/Control}"
    );
    land();

    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(forms).toEqual([
      { intent: "commit", name: "rework", message: "One change" },
    ]);
  });

  it("Ctrl+Enter with a refused Message shows the refusal and keeps it", async () => {
    uncommitted = 1;
    open(`/courses/${COURSE}?branch=rework`);
    await userEvent.click(commitButton());
    const dialog = page.getByRole("dialog");
    await userEvent.fill(dialog.getByLabelText("Message"), "v1.0.0");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await expect
      .element(dialog.getByRole("alert"))
      .toHaveTextContent('already has a Commit named "v1.0.0"');
    await expect
      .element(dialog.getByLabelText("Message"))
      .toHaveValue("v1.0.0");
  });

  it("is blocked by unresolved Conflicts, beside a chip that goes to resolve them", async () => {
    uncommitted = 4;
    conflicts = 2;
    open(`/courses/${COURSE}?branch=rework`);
    await expect.element(commitButton()).toBeDisabled();
    await expect
      .element(commitButton())
      .toHaveAttribute("title", "Resolve 2 Conflicts to Commit");
    await expect
      .element(bar().getByRole("link", { name: "2 Conflicts: resolve" }))
      .toHaveAttribute("href", `/courses/${COURSE}/conflicts?branch=rework`);
  });

  it("isn't offered on main, nor to someone who may not Commit the Branch", async () => {
    open(`/courses/${COURSE}?branch=main`);
    await expect.element(bar()).toHaveTextContent("Read-only");
    expect(commitButton().elements()).toHaveLength(0);
    cleanup();

    committable = false;
    uncommitted = 1;
    open(`/courses/${COURSE}?branch=rework`);
    await expect.element(count()).toBeVisible();
    expect(commitButton().elements()).toHaveLength(0);
  });
});
