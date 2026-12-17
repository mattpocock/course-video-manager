import { userEvent } from "@vitest/browser/context";
import { createRoutesStub, useLoaderData } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { choiceOfForm, type ConflictRow } from "./conflict-choice";
import { ConflictsView } from "./conflicts-view";

const titleConflict: ConflictRow = {
  id: "conflict-1",
  rule: "field",
  kind: "video",
  label: "Intro video",
  field: "title",
  base: "Intro",
  ours: "Intro (Branch)",
  theirs: "Intro (main)",
  resolution: null,
  resolvedValue: null,
};

let open: ConflictRow[] = [];
let title = "";

const App = createRoutesStub([
  {
    path: "/courses/:courseId/conflicts",
    loader: () => ({ conflicts: open }),
    Component: () => {
      const { conflicts } = useLoaderData<{ conflicts: ConflictRow[] }>();
      return (
        <>
          <p aria-label="Title in the Draft">{title}</p>
          <ConflictsView branch="rework" onMain={false} conflicts={conflicts} />
        </>
      );
    },
    action: async ({ request }) => {
      const form = Object.fromEntries(await request.formData());
      const parsed = choiceOfForm(form);
      if (!parsed.ok) return parsed;
      if (form.conflictId !== titleConflict.id) {
        return { ok: false, refused: "unknown Conflict" };
      }
      const { choice } = parsed;
      if ("take" in choice) {
        title = choice.take === "theirs" ? "Intro (main)" : "Intro (Branch)";
      } else if (typeof choice.value === "string") {
        title = choice.value;
      } else {
        return { ok: false, refused: "a title is text" };
      }
      open = [
        {
          ...titleConflict,
          resolution: "take" in choice ? choice.take : "value",
          resolvedValue: title,
        },
      ];
      return { ok: true };
    },
  },
]);

const url = "/courses/c1/conflicts?branch=rework";

describe("the Conflicts view", () => {
  beforeEach(() => {
    open = [titleConflict];
    title = "Intro (Branch)";
  });

  it("shows each side and resolves a Conflict with main's value", async () => {
    const screen = render(<App initialEntries={[url]} />);
    const card = screen.getByRole("listitem", {
      name: "Conflict on Intro video",
    });
    await expect
      .element(card.getByLabelText("Base"))
      .toHaveTextContent("Intro");
    await expect
      .element(card.getByLabelText("Theirs (main)"))
      .toHaveTextContent("Intro (main)");
    await userEvent.click(card.getByRole("button", { name: "Take theirs" }));
    await expect
      .element(screen.getByText(/No unresolved Conflicts on rework\./))
      .toBeVisible();
    await expect
      .element(screen.getByRole("region", { name: "Resolved" }))
      .toHaveTextContent("took theirs");
    await expect
      .element(screen.getByLabelText("Title in the Draft"))
      .toHaveTextContent("Intro (main)");
  });

  it("resolves with a value of your own, and says why a bad one is refused", async () => {
    const screen = render(<App initialEntries={[url]} />);
    const box = screen.getByLabelText("Your own value (JSON)");
    await expect.element(box).toHaveValue('"Intro (Branch)"');
    await userEvent.fill(box, "not json");
    await userEvent.click(
      screen.getByRole("button", { name: "Use this value" })
    );
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("That value is not JSON");
    await userEvent.fill(box, '"Intro, both"');
    await userEvent.click(
      screen.getByRole("button", { name: "Use this value" })
    );
    await expect
      .element(screen.getByLabelText("Title in the Draft"))
      .toHaveTextContent("Intro, both");
  });

  it("on main, says Conflicts live on a Branch", async () => {
    const Main = createRoutesStub([
      {
        path: "/",
        Component: () => <ConflictsView branch="main" onMain conflicts={[]} />,
      },
    ]);
    const screen = render(<Main initialEntries={["/"]} />);
    await expect
      .element(screen.getByText(/Conflicts live on a Branch, never on main/))
      .toBeVisible();
  });
});
