import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render } from "vitest-browser-react/pure";
import { page, userEvent } from "@vitest/browser/context";
import {
  createMemoryRouter,
  RouterProvider,
  useLoaderData,
} from "react-router";
import type {
  BranchesPage as BranchesPageData,
  ClosedBranchRow,
} from "@cvm/core/services/branches-page";
import type { BranchChangeRequest } from "@cvm/core/services/change-request-page";
import { toDate } from "@cvm/core/features/time/clock";
import { BranchesPage, type BranchesActionResult } from "./branches-page";

const COURSE = { id: "course-1", name: "Tiny Course" };
const AT = toDate(1_800_000_000_000);

interface FakeBranch {
  name: string;
  owner: string;
  editors: string[];
  uncommitted: string[];
  commitsAhead: number;
  mainMoved: boolean;
  changeRequest?: BranchChangeRequest;
}

let viewer = "alice";
let open: FakeBranch[] = [];
let closed: ClosedBranchRow[] = [];
let sent: Record<string, string>[] = [];

const pageOf = (): BranchesPageData => ({
  course: COURSE,
  canCreate: true,
  open: open.map((b) => {
    const owns = b.owner === viewer;
    return {
      ...b,
      createdAt: AT,
      uncommittedChanges: b.uncommitted.length,
      changeRequest: b.changeRequest ?? null,
      canEdit: owns || b.editors.includes(viewer),
      canDelete: owns,
      canRename: owns,
      canManageEditors: owns,
    };
  }),
  closed,
});

const refuse = (error: string): BranchesActionResult => ({ error });

const act = (form: Record<string, string>): BranchesActionResult => {
  sent.push(form);
  const name = form.name ?? "";
  const branch = open.find((b) => b.name === name);
  switch (form.intent ?? "") {
    case "create":
      if (name === "") return refuse("Name the Branch (and the person) first.");
      open.push({
        name,
        owner: viewer,
        editors: [],
        uncommitted: [],
        commitsAhead: 0,
        mainMoved: false,
      });
      return { error: null };
    case "open-change-request":
      if (branch === undefined) return refuse("no such Branch");
      if ((form.title ?? "") === "")
        return refuse("A Change Request needs a title.");
      branch.changeRequest = {
        id: "cr-1",
        title: form.title ?? "",
        state: "open",
        mergeCommit: null,
        mergedBy: null,
      };
      return { error: null };
    case "add-editor":
      branch?.editors.push(form.person ?? "");
      return { error: null };
    case "delete":
      if (branch === undefined || branch.owner !== viewer) {
        return refuse(`${viewer} may not delete Branch "${name}"`);
      }
      open = open.filter((b) => b !== branch);
      closed = [
        {
          name,
          owner: branch.owner,
          state: "deleted",
          closedBy: viewer,
          closedAt: AT,
          changeRequest: null,
        },
        ...closed,
      ];
      return { error: null };
    default:
      return { error: null };
  }
};

function Page() {
  return <BranchesPage page={useLoaderData<BranchesPageData>()} />;
}

const renderPage = () =>
  render(
    <RouterProvider
      router={createMemoryRouter(
        [
          {
            path: "/courses/:courseId/branches",
            loader: () => pageOf(),
            action: async ({ request }) =>
              act(
                Object.fromEntries(
                  [...(await request.formData()).entries()].map(([k, v]) => [
                    k,
                    String(v),
                  ])
                )
              ),
            Component: Page,
          },
        ],
        { initialEntries: [`/courses/${COURSE.id}/branches`] }
      )}
    />
  );

const row = (name: string) =>
  page.getByRole("row", { name: `Branch ${name}`, exact: true });
const closedRow = (name: string) =>
  page.getByRole("row", { name: `Closed Branch ${name}` });

beforeEach(async () => {
  await page.viewport(1400, 900);
  viewer = "alice";
  open = [
    {
      name: "polish",
      owner: "alice",
      editors: [],
      uncommitted: ['Video "welcome": changed title', 'Lesson "setup": added'],
      commitsAhead: 3,
      mainMoved: true,
    },
  ];
  closed = [];
  sent = [];
});

afterEach(() => {
  cleanup();
});

describe("the Branches page", () => {
  it("creates a Branch, lists it with its counts, adds an editor, and deletes it", async () => {
    renderPage();
    await expect.element(row("polish")).toBeVisible();

    await userEvent.fill(page.getByLabelText("New Branch"), "rework");
    await page.getByRole("button", { name: "Create Branch" }).click();

    await expect.element(row("rework")).toBeVisible();
    await expect.element(page.getByLabelText("New Branch")).toHaveValue("");
    await expect
      .element(row("rework").getByLabelText("Uncommitted changes"))
      .toHaveTextContent("0 uncommitted changes");
    await expect
      .element(row("rework").getByLabelText("Commits ahead of main"))
      .toHaveTextContent("0 Commits ahead");
    await expect
      .element(row("rework").getByLabelText("main", { exact: true }))
      .toHaveTextContent("up to date");
    await expect
      .element(row("polish").getByLabelText("Uncommitted changes"))
      .toHaveTextContent("2 uncommitted changes");
    await expect
      .element(row("polish").getByLabelText("Commits ahead of main"))
      .toHaveTextContent("3 Commits ahead");
    await expect
      .element(row("polish").getByLabelText("main", { exact: true }))
      .toHaveTextContent("main has moved");

    await userEvent.fill(
      page.getByLabelText("Branch Editor to add to rework"),
      "bob"
    );
    await row("rework").getByRole("button", { name: "Add Editor" }).click();
    await expect
      .element(
        page.getByRole("button", {
          name: "Remove bob as a Branch Editor of rework",
        })
      )
      .toBeVisible();
    await expect
      .element(page.getByLabelText("Branch Editor to add to rework"))
      .toHaveValue("");

    await row("rework").getByRole("button", { name: "Delete" }).click();
    const dialog = page.getByRole("dialog");
    await expect.element(dialog).toHaveTextContent('Delete Branch "rework"?');
    await expect.element(dialog).toHaveTextContent("no uncommitted changes");
    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect.element(closedRow("rework")).toBeVisible();
    await expect.element(closedRow("rework")).toHaveTextContent("deleted");
    await expect.element(closedRow("rework")).toHaveTextContent("alice");
    await expect.element(row("rework")).not.toBeInTheDocument();
    expect(sent.map((f) => f.intent)).toEqual([
      "create",
      "add-editor",
      "delete",
    ]);
  });

  it("confirms a delete by naming the uncommitted changes that will be lost", async () => {
    renderPage();
    await row("polish").getByRole("button", { name: "Delete" }).click();
    const lost = page.getByRole("list", {
      name: "Uncommitted changes that will be lost",
    });
    await expect
      .element(lost)
      .toHaveTextContent('Video "welcome": changed title');
    await expect.element(lost).toHaveTextContent('Lesson "setup": added');
    await expect
      .element(page.getByRole("dialog"))
      .toHaveTextContent("Its 2 uncommitted changes will be lost");

    await page.getByRole("button", { name: "Cancel" }).click();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(sent).toEqual([]);
  });

  it("shows a Member someone else's Branch read-only, with no Delete", async () => {
    viewer = "bob";
    renderPage();
    await expect.element(row("polish")).toBeVisible();
    await expect.element(row("polish")).toHaveTextContent("alice");
    await expect
      .element(row("polish").getByLabelText("Uncommitted changes"))
      .toHaveTextContent("2 uncommitted changes");
    await expect
      .element(row("polish").getByRole("button", { name: "Delete" }))
      .not.toBeInTheDocument();
    await expect
      .element(row("polish").getByRole("button", { name: "Add Editor" }))
      .not.toBeInTheDocument();
    await expect
      .element(row("polish").getByRole("button", { name: "Update from main" }))
      .not.toBeInTheDocument();
  });

  it("offers Update from main to the owner once main has moved", async () => {
    renderPage();
    await row("polish")
      .getByRole("button", { name: "Update from main" })
      .click();
    await expect
      .poll(() => sent)
      .toEqual([{ intent: "update", name: "polish" }]);
  });

  it("links each open Branch to its Conflicts view", async () => {
    renderPage();
    await expect
      .element(row("polish").getByRole("link", { name: "Conflicts" }))
      .toHaveAttribute("href", `/courses/${COURSE.id}/conflicts?branch=polish`);
  });

  it("lets any Member open a Change Request for a Branch with Commits ahead, then links to it", async () => {
    viewer = "bob";
    renderPage();
    await row("polish")
      .getByRole("button", { name: "Open Change Request" })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Open" }).click();
    await expect
      .element(dialog.getByRole("alert"))
      .toHaveTextContent("needs a title");
    await userEvent.fill(dialog.getByLabelText("Title"), "Polish the intro");
    await userEvent.fill(dialog.getByLabelText("Description"), "Tighter.");
    await dialog.getByRole("button", { name: "Open" }).click();

    await expect
      .element(row("polish").getByRole("link", { name: "Polish the intro" }))
      .toHaveAttribute("href", `/courses/${COURSE.id}/change-requests/cr-1`);
    await expect
      .element(
        row("polish").getByRole("button", { name: "Open Change Request" })
      )
      .not.toBeInTheDocument();
    expect(sent.at(-1)).toEqual({
      intent: "open-change-request",
      name: "polish",
      title: "Polish the intro",
      description: "Tighter.",
    });
  });

  it("lists a merged Branch with its Change Request and merge Commit", async () => {
    closed = [
      {
        name: "landed",
        owner: "alice",
        state: "merged",
        closedBy: "alice",
        closedAt: AT,
        changeRequest: {
          id: "cr-9",
          title: "Land the outline",
          state: "merged",
          mergeCommit: "42a1b2c3-1111-4000-8000-000000000001",
          mergedBy: "alice",
        },
      },
    ];
    renderPage();
    await expect
      .element(
        closedRow("landed").getByRole("link", { name: "Land the outline" })
      )
      .toHaveAttribute("href", `/courses/${COURSE.id}/change-requests/cr-9`);
    await expect
      .element(closedRow("landed").getByLabelText("Merge Commit"))
      .toHaveTextContent(/^42a1b2c$/);
  });
});
