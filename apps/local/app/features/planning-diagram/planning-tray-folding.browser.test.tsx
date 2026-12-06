import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react/pure";
import { page, userEvent } from "@vitest/browser/context";
import { readStored, removeStoredByPrefix } from "@/hooks/use-local-storage";
import {
  boxOf,
  editor,
  mountPlanningCanvas,
  nextFrame,
  nextId,
  openDiagram,
  openDiagramOn,
  runtime,
  seed,
} from "./planning-canvas-harness";
import { createInMemoryPlanningStore } from "@/packages/planning-diagram/store";
import { planningPaletteCommands } from "./planning-palette";
import { PlanningTray } from "./planning-tray";
import { createTrayFolding } from "./tray-folding";

mountPlanningCanvas();

describe("folding Sections in the tray", () => {
  const COURSE = "fold-course";
  const FOLD_KEY = `planning-diagram:${COURSE}:tray-folded`;
  let tray: { unmount: () => void } | null = null;
  afterEach(() => {
    tray?.unmount();
    tray = null;
    removeStoredByPrefix([FOLD_KEY, "planning-diagram:another-course:"]);
  });
  const showTray = (courseId = COURSE) => {
    const current = runtime;
    if (!current) throw new Error("no runtime");
    tray = render(
      <div
        style={{ position: "fixed", top: 0, right: 0, bottom: 0, zIndex: 1000 }}
      >
        <PlanningTray runtime={current} folding={createTrayFolding(courseId)} />
      </div>
    );
  };
  const openTrayWithUnplacedGoals = async () => {
    const store = await openWithCInSecondSection();
    runtime?.unplace([boxOf("a").id, boxOf("b").id, boxOf("c").id]);
    await nextFrame();
    showTray();
    return store;
  };
  const inTray = () => page.getByRole("complementary");
  const openWithCInSecondSection = () =>
    openDiagramOn(
      createInMemoryPlanningStore(
        {
          ...seed,
          lessons: [
            ...seed.lessons,
            {
              id: "lesson-of-section-2",
              sectionId: "section-2",
              title: "Second Synthetic Lesson",
            },
          ],
          goals: seed.goals.map((goal) =>
            goal.id === "c"
              ? {
                  ...goal,
                  lessonId: "lesson-of-section-2",
                  sectionId: "section-2",
                }
              : goal
          ),
        },
        { newId: nextId }
      )
    );
  const goalRow = (title: string) =>
    inTray().getByRole("button", { name: title });

  const sectionHeading = (title: string) =>
    inTray().getByRole("heading", { name: title, exact: true });

  it("folds and unfolds a Section by clicking its header, and a double-click still renames it", async () => {
    const store = await openTrayWithUnplacedGoals();

    await sectionHeading("Synthetic Section").click();
    await expect
      .element(goalRow("Read a synthetic annotation"))
      .not.toBeInTheDocument();

    await userEvent.dblClick(sectionHeading("Synthetic Section"));
    await inTray()
      .getByRole("textbox", { name: "Section title" })
      .fill("Renamed Folded Section");
    await userEvent.keyboard("{Enter}");
    expect(store.getState().sections[0]?.title).toBe("Renamed Folded Section");
    await expect
      .element(goalRow("Read a synthetic annotation"))
      .not.toBeInTheDocument();

    await sectionHeading("Renamed Folded Section").click();
    await expect
      .element(goalRow("Read a synthetic annotation"))
      .toBeInTheDocument();
  });

  it("leaves the fold alone when a double-click opens the rename", async () => {
    await openTrayWithUnplacedGoals();

    await userEvent.dblClick(sectionHeading("Synthetic Section"));
    await expect
      .element(inTray().getByRole("textbox", { name: "Section title" }))
      .toBeInTheDocument();
    await expect
      .element(goalRow("Read a synthetic annotation"))
      .toBeInTheDocument();
  });

  it("folds and unfolds every Section from any Section header's menu", async () => {
    await openTrayWithUnplacedGoals();

    await userEvent.click(sectionHeading("Second Synthetic Section"), {
      button: "right",
    });
    await page.getByRole("menuitem", { name: "Fold All", exact: true }).click();
    await expect
      .element(goalRow("Read a synthetic annotation"))
      .not.toBeInTheDocument();
    await expect
      .element(goalRow("Infer a synthetic return"))
      .not.toBeInTheDocument();

    await userEvent.click(sectionHeading("Synthetic Section"), {
      button: "right",
    });
    await page
      .getByRole("menuitem", { name: "Unfold All", exact: true })
      .click();
    await expect
      .element(goalRow("Read a synthetic annotation"))
      .toBeInTheDocument();
    await expect
      .element(goalRow("Infer a synthetic return"))
      .toBeInTheDocument();
  });

  it("remembers the fold in this browser for the Course alone, apart from the diagram's data", async () => {
    await openTrayWithUnplacedGoals();
    await inTray()
      .getByRole("button", { name: "Fold Synthetic Section", exact: true })
      .click();

    tray?.unmount();
    showTray();
    await expect
      .element(goalRow("Infer a synthetic return"))
      .toBeInTheDocument();
    await expect
      .element(goalRow("Read a synthetic annotation"))
      .not.toBeInTheDocument();

    tray?.unmount();
    showTray("another-course");
    await expect
      .element(goalRow("Read a synthetic annotation"))
      .toBeInTheDocument();
    expect(readStored(`planning-diagram:${COURSE}:store`)).toBeNull();
    expect(readStored(`planning-diagram:${COURSE}:canvas`)).toBeNull();
  });

  it("keeps a folded Section folded when a goal is cut into it", async () => {
    await openWithCInSecondSection();
    showTray();
    await inTray()
      .getByRole("button", {
        name: "Fold Second Synthetic Section",
        exact: true,
      })
      .click();

    editor.deleteShapes([boxOf("c").id]);
    await nextFrame();
    await nextFrame();

    expect(runtime?.drift.get().unplacedGoals.map((g) => g.id)).toEqual(["c"]);
    await expect
      .element(
        inTray().getByRole("button", {
          name: "Unfold Second Synthetic Section",
          exact: true,
        })
      )
      .toBeInTheDocument();
    await expect
      .element(goalRow("Infer a synthetic return"))
      .not.toBeInTheDocument();
  });

  it("folds and unfolds every Section from the Ctrl+K palette", async () => {
    await openTrayWithUnplacedGoals();
    const current = runtime;
    if (!current) throw new Error("no runtime");
    const folding = createTrayFolding(COURSE);
    const run = (label: string) => {
      const command = planningPaletteCommands(current, folding).find(
        (c) => c.label === label
      );
      if (!command) throw new Error(`no "${label}" command`);
      command.run();
    };

    run("Fold all Sections");
    expect([...folding.folded.get()]).toEqual([
      "no-lesson",
      "section-1",
      "section-2",
    ]);
    run("Unfold all Sections");
    expect([...folding.folded.get()]).toEqual([]);
  });

  it("shows a Section with nothing unplaced as its header and count alone, with no empty-state line", async () => {
    await openDiagram();
    showTray();
    const header = inTray()
      .getByRole("heading", { name: "Synthetic Section", exact: true })
      .element().parentElement;
    if (!header) throw new Error("no header");

    expect(header.textContent).toBe("Synthetic Section3/3");
    expect(inTray().element().textContent).not.toContain(
      "Every goal is on the diagram"
    );
    expect(
      inTray().getByRole("heading", { name: "Unplaced goals" }).element()
        .parentElement?.textContent
    ).toBe("Unplaced goals");
    await expect
      .element(inTray().getByRole("button", { name: "Add Section" }))
      .toBeInTheDocument();
  });

  it("folds a Section from its chevron, hiding its goals, and unfolds it again", async () => {
    await openTrayWithUnplacedGoals();
    await expect
      .element(goalRow("Read a synthetic annotation"))
      .toBeInTheDocument();

    await inTray()
      .getByRole("button", { name: "Fold Synthetic Section", exact: true })
      .click();
    await expect
      .element(goalRow("Read a synthetic annotation"))
      .not.toBeInTheDocument();
    await expect
      .element(goalRow("Write a synthetic generic"))
      .not.toBeInTheDocument();

    await inTray()
      .getByRole("button", { name: "Unfold Synthetic Section", exact: true })
      .click();
    await expect
      .element(goalRow("Read a synthetic annotation"))
      .toBeInTheDocument();
  });
});
