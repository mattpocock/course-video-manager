import { userEvent } from "@vitest/browser/context";
import { createRoutesStub, useLoaderData } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import type { ChangeRequestPage } from "@cvm/core/services/change-request-page";
import type { TreeEntity } from "@cvm/core/services/tree-diff";
import { toDate } from "@cvm/core/features/time/clock";
import { ChangeRequestView } from "./change-request-view";

const entity = (
  kind: TreeEntity["kind"],
  lineageId: string,
  parent: string | null,
  title: string
): TreeEntity => ({
  kind,
  lineageId,
  id: `${lineageId}-row`,
  label: title,
  parent,
  order: 1,
  live: true,
  fields: { title: JSON.stringify(title), description: '""' },
});

const mainPlan = [
  entity("section", "s1", null, "01-intro"),
  entity("lesson", "l1", "s1", "Welcome"),
  entity("learningGoal", "g1", "l1", "Read a type"),
];

const openPage: ChangeRequestPage = {
  course: { id: "c1", name: "Synthetic Course" },
  changeRequest: {
    id: "cr-1",
    courseId: "c1",
    branchId: "b1",
    branch: "rework",
    title: "Rework the intro",
    description: "Shorter and sharper.",
    author: "ada",
    state: "open",
    mergeCommit: null,
    mergedBy: null,
    createdAt: toDate(1_796_000_000_000),
    closedAt: null,
  },
  main: { entities: mainPlan, relations: [] },
  merged: {
    entities: [
      ...mainPlan,
      { ...entity("learningGoal", "g2", "l1", "Narrow a union"), order: 2 },
    ],
    relations: [{ kind: "learningGoalDependency", from: "g2", to: "g1" }],
  },
  preview: [
    {
      kind: "section",
      lineageId: "s1",
      id: "s1-row",
      label: "01-intro",
      change: null,
      children: [
        {
          kind: "lesson",
          lineageId: "l1",
          id: "l1-row",
          label: "Welcome",
          change: null,
          children: [
            {
              kind: "video",
              lineageId: "v1",
              id: "v1-row",
              label: "intro-v2.mp4",
              change: "changed",
              children: [],
            },
          ],
        },
      ],
    },
  ],
  conflicts: [],
  canMerge: true,
  canClose: true,
};

let page: ChangeRequestPage = openPage;
let refuseWith: string | null = null;

const App = createRoutesStub([
  {
    path: "/courses/:courseId/change-requests/:id",
    loader: () => page,
    Component: () => (
      <ChangeRequestView page={useLoaderData<ChangeRequestPage>()} />
    ),
    action: async ({ request }) => {
      const form = Object.fromEntries(await request.formData());
      if (refuseWith !== null) return { error: refuseWith };
      if (form.intent === "merge") {
        page = {
          ...page,
          changeRequest: {
            ...page.changeRequest,
            state: "merged",
            mergeCommit: "4d3c2b1a-1111-4000-8000-000000000001",
            mergedBy: "matt",
            closedAt: toDate(1_796_086_400_000),
          },
          canMerge: false,
          canClose: false,
        };
      }
      return { error: null };
    },
  },
]);

const url = "/courses/c1/change-requests/cr-1";

describe("the Change Request page", () => {
  beforeEach(() => {
    page = openPage;
    refuseWith = null;
  });

  it("shows the review diff and the merged-order preview, then merges in one click", async () => {
    const screen = render(<App initialEntries={[url]} />);
    await expect
      .element(screen.getByRole("heading", { name: "Rework the intro" }))
      .toBeVisible();
    const changes = screen.getByRole("region", {
      name: "Changes against main",
    });
    await userEvent.click(
      changes.getByRole("button", { name: "Lesson Welcome" })
    );
    await userEvent.click(
      changes.getByRole("button", { name: "Learning Goal Narrow a union" })
    );
    await expect
      .element(changes.getByLabelText("Learning Goal detail"))
      .toHaveTextContent("Needs (1)");
    await expect
      .element(changes.getByLabelText("Narrow a union needs Read a type"))
      .toHaveTextContent("A");
    const preview = screen.getByRole("region", { name: "Merged order" });
    await expect.element(preview).toHaveTextContent("01-intro");
    await expect
      .element(preview.getByRole("listitem", { name: "video intro-v2.mp4" }))
      .toHaveTextContent("changed");

    await userEvent.click(screen.getByRole("button", { name: "Merge" }));

    await expect
      .element(screen.getByLabelText("State"))
      .toHaveTextContent("merged");
    await expect
      .element(screen.getByText(/Merged by matt as 4d3c2b1(?!a)/))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Merge" }))
      .not.toBeInTheDocument();
  });

  it("says why a merge was refused", async () => {
    refuseWith =
      'main has moved since Branch "rework" last merged it. Run Update from main on the Branch.';
    const screen = render(<App initialEntries={[url]} />);
    await userEvent.click(screen.getByRole("button", { name: "Merge" }));
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Run Update from main");
    await expect
      .element(screen.getByLabelText("State"))
      .toHaveTextContent("open");
  });

  it("holds Merge back while main conflicts, and points at Update from main", async () => {
    page = {
      ...openPage,
      conflicts: [
        {
          id: null,
          rule: "field",
          kind: "video",
          lineageId: "v1",
          label: "intro.mp4",
          field: "title",
          base: '"intro.mp4"',
          ours: '"intro-v2.mp4"',
          theirs: '"intro-main.mp4"',
        },
      ],
    };
    const screen = render(<App initialEntries={[url]} />);
    const conflicts = screen.getByRole("region", {
      name: "Conflicts with main",
    });
    await expect.element(conflicts).toHaveTextContent("intro.mp4");
    await expect.element(conflicts).toHaveTextContent("Update from main");
    await expect
      .element(screen.getByRole("button", { name: "Merge" }))
      .toBeDisabled();
  });

  it("offers no Merge to someone without Can Merge", async () => {
    page = { ...openPage, canMerge: false, canClose: false };
    const screen = render(<App initialEntries={[url]} />);
    await expect
      .element(screen.getByText(/Merging needs Can Merge/))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Merge" }))
      .not.toBeInTheDocument();
  });
});
