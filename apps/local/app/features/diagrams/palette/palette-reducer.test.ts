import { describe, it, expect } from "vitest";
import { fromPartial } from "@total-typescript/shoehorn";
import { ReducerTester } from "@/test-utils/reducer-tester";
import type { CvmIconShape } from "@/features/diagrams/cvm-icon-shape";
import { ROOT_ACTIONS } from "./palette-model";
import {
  INITIAL_NAV,
  createInitialPaletteState,
  currentPage,
  paletteReducer,
  selectComponents,
  selectRootActions,
  type ComponentSummary,
  type PageKey,
} from "./palette-reducer";
import type { DiagramHit, DrawingHit } from "./diagram-hits";

const summoned = (
  page: PageKey | null = null,
  selection: {
    hasSelection?: boolean;
    selectedIcon?: CvmIconShape;
    hostsDiagram?: boolean;
  } = {}
): paletteReducer.Action => ({
  type: "palette-summoned",
  page,
  hasSelection: selection.hasSelection ?? false,
  selectedIcon: selection.selectedIcon ?? null,
  recentIcons: [],
  hostsDiagram: selection.hostsDiagram ?? true,
  savesComponents: true,
  hostCommands: [],
});

const row = (id: string) => {
  const action = ROOT_ACTIONS.find((a) => a.id === id);
  if (!action) throw new Error(`no root action ${id}`);
  return { type: "root-action-picked" as const, action };
};

const tester = () =>
  new ReducerTester(paletteReducer, createInitialPaletteState());

const page = (t: ReturnType<typeof tester>) => currentPage(t.getState().nav);

const box: ComponentSummary = { id: "c1", name: "Box" };
const arrow: ComponentSummary = { id: "c2", name: "Arrow" };

/** Summoned onto the library, with two components listed. */
const onComponents = () =>
  tester()
    .send(summoned())
    .send(row("insert-component"))
    .send({ type: "components-listed", components: [box, arrow] })
    .resetExec();

const hit = (diagramId: string): DrawingHit => ({
  diagramId,
  snapshotId: "s1",
  diagramName: diagramId,
  contentHash: null,
  searchText: null,
  source: "snapshot",
});

/** A past Thumbnail's drawing, found by the same diagram search. */
const thumbnailHit: DiagramHit = {
  source: "thumbnail-diagram",
  thumbnailId: "t1",
  videoId: "v1",
  videoTitle: "Agent loops",
  searchText: null,
};

describe("summoning", () => {
  it("always lands on the root with an empty query, whatever the last session did", () => {
    const t = tester()
      .send(summoned())
      .send(row("insert-icon"))
      .send({ type: "query-typed", query: "datab" })
      .send({ type: "highlight-moved", value: "database" })
      .send({ type: "palette-dismissed" })
      .send(summoned());
    expect(t.getState().open).toBe(true);
    expect(t.getState().nav).toEqual(INITIAL_NAV);
  });

  it("opens onto a page with the root beneath it, so Esc backs out instead of closing", () => {
    const t = tester().send(summoned("diagrams"));
    expect(page(t)).toBe("diagrams");
    t.send({ type: "escape-pressed" });
    expect(page(t)).toBe("root");
    expect(t.getState().open).toBe(true);
  });

  it("collapses a deep stack and clears its query, rather than piling onto it", () => {
    // Cmd+F pressed from two pages down is still "take me to the search".
    const t = onComponents()
      .send({ type: "rename-component-clicked", component: box })
      .send({ type: "query-typed", query: "Bo" })
      .send(summoned("diagrams"));
    expect(t.getState().nav).toEqual({
      stack: ["root", "diagrams"],
      query: "",
      value: "",
    });
  });

  it("searches again when Cmd+F is pressed a second time", () => {
    // Opened onto the search, Esc back to the root, Cmd+F again: never a dead
    // keypress.
    const t = tester()
      .send(summoned("diagrams"))
      .send({ type: "escape-pressed" })
      .send(summoned("diagrams"));
    expect(t.getEffects()).toEqual([
      { type: "search-diagrams", query: "", seq: 1, delayMs: 0 },
      { type: "search-diagrams", query: "", seq: 2, delayMs: 0 },
    ]);
  });

  it("is dismissed by a click away", () => {
    const t = tester().send(summoned()).send({ type: "palette-dismissed" });
    expect(t.getState().open).toBe(false);
  });
});

describe("the page stack", () => {
  it("clears the query and the highlight when a row opens a page", () => {
    const t = tester()
      .send(summoned())
      .send({ type: "query-typed", query: "ins" })
      .send({ type: "highlight-moved", value: "insert-icon" })
      .send(row("insert-icon"));
    expect(t.getState().nav).toEqual({
      stack: ["root", "icons"],
      query: "",
      value: "",
    });
  });

  it("unwinds one Esc at a time, clearing the query, and closes only at the root", () => {
    // A mis-typed query on a nested page must not throw you all the way out.
    const t = onComponents()
      .send({ type: "rename-component-clicked", component: box })
      .send({ type: "query-typed", query: "xyzzy" })
      .send({ type: "escape-pressed" });
    expect(page(t)).toBe("components");
    expect(t.getState().nav.query).toBe("");
    t.send({ type: "escape-pressed" });
    expect(page(t)).toBe("root");
    expect(t.getState().open).toBe(true);
    t.send({ type: "escape-pressed" });
    expect(t.getState().open).toBe(false);
  });

  it("steps back on Backspace only once the query is empty, and never closes", () => {
    const t = tester()
      .send(summoned())
      .send(row("insert-icon"))
      .send({ type: "query-typed", query: "d" })
      .send({ type: "backspace-pressed" });
    expect(page(t)).toBe("icons");
    expect(t.getState().nav.query).toBe("d");

    t.send({ type: "query-typed", query: "" }).send({
      type: "backspace-pressed",
    });
    expect(page(t)).toBe("root");

    t.send({ type: "backspace-pressed" });
    expect(page(t)).toBe("root");
    expect(t.getState().open).toBe(true);
  });

  it("reads the root for an impossible empty stack", () => {
    expect(currentPage({ stack: [], query: "", value: "" })).toBe("root");
  });
});

describe("root commands", () => {
  it("fire and close the palette", () => {
    const t = tester().send(summoned()).send(row("preserve-snapshot"));
    expect(t.getState().open).toBe(false);
    expect(t.getEffects()).toEqual([
      { type: "run-root-command", command: "preserve-snapshot" },
    ]);
  });
});

describe("icons", () => {
  it("closes when an icon lands, and records it as recent", () => {
    const t = tester()
      .send(summoned())
      .send(row("insert-icon"))
      .send({ type: "icon-picked", name: "database" })
      .send({ type: "icon-inserted", name: "database", landed: true });
    expect(t.getState().open).toBe(false);
    expect(t.getEffects()).toEqual([
      { type: "insert-icon", name: "database" },
      { type: "record-icon-use", name: "database" },
    ]);
  });

  it("stays up at the shape cap, and records nothing", () => {
    const t = tester()
      .send(summoned())
      .send(row("insert-icon"))
      .send({ type: "icon-picked", name: "database" })
      .send({ type: "icon-inserted", name: "database", landed: false });
    expect(t.getState().open).toBe(true);
    expect(t.getEffects()).toEqual([{ type: "insert-icon", name: "database" }]);
  });

  it("replaces the selected icon, and stays up with an error if it has gone", () => {
    const selectedIcon = fromPartial<CvmIconShape>({ id: "shape:icon1" });
    const t = tester()
      .send(summoned(null, { hasSelection: true, selectedIcon }))
      .send(row("replace-icon"))
      .send({ type: "replacement-icon-picked", name: "server" })
      .send({ type: "icon-replace-failed" });
    expect(t.getState().open).toBe(true);
    expect(t.getEffects()).toEqual([
      { type: "replace-icon", shapeId: "shape:icon1", name: "server" },
      { type: "report-error", message: "That icon is no longer on the canvas" },
    ]);

    t.send({ type: "replacement-icon-picked", name: "server" }).send({
      type: "icon-replaced",
    });
    expect(t.getState().open).toBe(false);
  });
});

describe("components", () => {
  it("lists the library on the way in, and filters it by name in its own order", () => {
    const t = tester().send(summoned()).send(row("insert-component"));
    expect(t.getEffects()).toEqual([{ type: "list-components" }]);

    t.send({ type: "components-listed", components: [box, arrow] }).send({
      type: "query-typed",
      query: "arr",
    });
    expect(selectComponents(t.getState())).toEqual([arrow]);
  });

  it("keeps the previous list when a re-list fails", () => {
    const t = onComponents()
      .send({ type: "escape-pressed" })
      .send(row("insert-component"))
      .send({ type: "components-list-failed" });
    expect(t.getState().components).toEqual([box, arrow]);
  });

  it("closes once a component lands, with the spinner only if it was slow", () => {
    const t = onComponents().send({
      type: "component-picked",
      component: box,
    });
    expect(t.getState().busy).toBe(false);
    t.send({ type: "spinner-delay-elapsed" });
    expect(t.getState().busy).toBe(true);

    t.send({ type: "component-inserted", landed: true });
    expect(t.getState()).toMatchObject({ open: false, busy: false });
    expect(t.getEffects()).toEqual([
      { type: "insert-component", componentId: "c1" },
      { type: "wait-for-spinner", delayMs: 150 },
      { type: "report-success" },
    ]);
  });

  it("ignores a second Enter while an insert is in flight, and stays up at the shape cap", () => {
    const t = onComponents()
      .send({ type: "component-picked", component: box })
      .send({ type: "component-picked", component: box })
      .send({ type: "component-inserted", landed: false });
    expect(t.getState()).toMatchObject({ open: true, working: false });
    expect(t.getEffects()).toEqual([
      { type: "insert-component", componentId: "c1" },
      { type: "wait-for-spinner", delayMs: 150 },
    ]);
  });

  it("drops the tile of a component another window deleted", () => {
    const t = onComponents()
      .send({ type: "component-picked", component: box })
      .send({
        type: "component-insert-failed",
        componentId: "c1",
        reason: "gone",
      });
    expect(t.getState().components).toEqual([arrow]);
    expect(t.getState().open).toBe(true);
    expect(t.getEffects()).toEqual([
      { type: "insert-component", componentId: "c1" },
      { type: "wait-for-spinner", delayMs: 150 },
      { type: "report-error", message: "That component no longer exists" },
    ]);
  });

  it("saves the selection under its trimmed name, and blocks an empty one", () => {
    const t = tester()
      .send(summoned(null, { hasSelection: true }))
      .send(row("save-component"))
      .send({ type: "name-submitted", name: "   " });
    expect(t.getEffects()).toEqual([]);

    t.send({ type: "name-submitted", name: " Server rack " }).send({
      type: "component-saved",
    });
    expect(t.getState().open).toBe(false);
    expect(t.getEffects()).toEqual([
      { type: "save-component", name: "Server rack" },
      { type: "wait-for-spinner", delayMs: 150 },
      { type: "report-success" },
    ]);
  });

  it("renames the component under edit and returns to the library showing the new name", () => {
    const t = onComponents()
      .send({ type: "rename-component-clicked", component: box })
      .send({ type: "query-typed", query: "Crate " })
      .send({ type: "name-submitted", name: "Crate " })
      .send({ type: "component-renamed", componentId: "c1", name: "Crate" });
    expect(page(t)).toBe("components");
    expect(t.getState().components).toEqual([
      { id: "c1", name: "Crate" },
      arrow,
    ]);
    expect(t.getEffects()).toEqual([
      { type: "rename-component", componentId: "c1", name: "Crate" },
      { type: "report-success" },
      { type: "list-components" },
    ]);
  });

  it("stays on the rename page when the rename fails", () => {
    const t = onComponents()
      .send({ type: "rename-component-clicked", component: box })
      .send({ type: "name-submitted", name: "Crate" })
      .send({ type: "component-rename-failed" });
    expect(page(t)).toBe("renameComponent");
    expect(t.getEffects()).toEqual([
      { type: "rename-component", componentId: "c1", name: "Crate" },
      { type: "report-error", message: "Couldn't rename that component" },
    ]);
  });

  it("removes a deleted component's tile, and keeps it when the delete fails", () => {
    const t = onComponents()
      .send({ type: "delete-component-clicked", componentId: "c2" })
      .send({ type: "component-delete-failed" });
    expect(t.getState().components).toEqual([box, arrow]);

    t.send({ type: "delete-component-clicked", componentId: "c2" }).send({
      type: "component-deleted",
      componentId: "c2",
    });
    expect(t.getState().components).toEqual([box]);
    expect(t.getEffects()).toEqual([
      { type: "delete-component", componentId: "c2" },
      { type: "report-error", message: "Couldn't delete that component" },
      { type: "delete-component", componentId: "c2" },
      { type: "report-success" },
    ]);
  });
});

describe("diagrams", () => {
  it("debounces typed searches and ignores an answer to an older one", () => {
    const t = tester()
      .send(summoned("diagrams"))
      .send({ type: "query-typed", query: "a" })
      .send({ type: "query-typed", query: "au " })
      .send({ type: "diagrams-found", seq: 2, hits: [hit("old")] });
    expect(t.getState()).toMatchObject({ diagramHits: [], searching: true });

    t.send({ type: "diagrams-found", seq: 3, hits: [hit("auth")] });
    expect(t.getState()).toMatchObject({
      diagramHits: [hit("auth")],
      searching: false,
    });
    expect(t.getEffects()).toEqual([
      { type: "search-diagrams", query: "", seq: 1, delayMs: 0 },
      { type: "search-diagrams", query: "a", seq: 2, delayMs: 180 },
      { type: "search-diagrams", query: "au", seq: 3, delayMs: 180 },
    ]);
  });

  it("goes to a DiagramSnapshot hit by opening its Diagram with the snapshot highlighted, never restoring it, and closes once there", () => {
    const t = tester()
      .send(summoned("diagrams"))
      .resetExec()
      .send({ type: "diagram-picked", hit: hit("auth") });
    expect(t.getState().open).toBe(true);
    expect(t.getEffects()).toEqual([
      {
        type: "go-to-diagram",
        target: {
          diagramId: "auth",
          source: "snapshot",
          highlightSnapshotId: "s1",
        },
      },
    ]);
    // Looking at a snapshot never changes what the next Clip is filmed against.
    expect(t.getEffects().map((e) => e.type)).not.toContain("run-root-command");

    t.send({ type: "went-to-diagram" });
    expect(t.getState().open).toBe(false);
  });

  it("goes to a Diagram hit's head, with nothing highlighted", () => {
    const t = tester()
      .send(summoned("diagrams"))
      .resetExec()
      .send({
        type: "diagram-picked",
        hit: { ...hit("auth"), snapshotId: null, source: "current" },
      });
    expect(t.getEffects()).toEqual([
      {
        type: "go-to-diagram",
        target: {
          diagramId: "auth",
          source: "current",
          highlightSnapshotId: null,
        },
      },
    ]);
  });

  it("goes to a Thumbnail Diagram hit by opening its Thumbnail", () => {
    const t = tester()
      .send(summoned("diagrams"))
      .send({ type: "diagrams-found", seq: 1, hits: [thumbnailHit] })
      .resetExec()
      .send({ type: "diagram-picked", hit: thumbnailHit });
    expect(t.getEffects()).toEqual([
      {
        type: "go-to-diagram",
        target: {
          source: "thumbnail-diagram",
          thumbnailId: "t1",
          videoId: "v1",
        },
      },
    ]);
  });

  it("renames the open diagram under its trimmed name, then closes", () => {
    const t = tester()
      .send(summoned())
      .send(row("rename-diagram"))
      .send({ type: "name-submitted", name: " Auth flow " })
      .send({ type: "diagram-renamed" });
    expect(t.getState().open).toBe(false);
    expect(t.getEffects()).toEqual([
      { type: "rename-diagram", name: "Auth flow" },
    ]);
  });
});

describe("insert diagram", () => {
  /** On the Insert diagram page, its first search answered. */
  const onInsertDiagram = (hits: DiagramHit[] = [hit("auth")]) =>
    tester()
      .send(summoned())
      .send(row("insert-diagram"))
      .send({ type: "diagrams-found", seq: 1, hits })
      .resetExec();

  it("sits in the Insert group, next to icons and components", () => {
    const insert = ROOT_ACTIONS.filter((a) => a.group === "Insert").map(
      (a) => a.label
    );
    expect(insert).toEqual(
      expect.arrayContaining([
        "Insert icon",
        "Insert component",
        "Insert diagram",
      ])
    );
  });

  it("opens the same diagram search, which searches on the way in and as you type", () => {
    const t = tester()
      .send(summoned())
      .send(row("insert-diagram"))
      .send({ type: "query-typed", query: "auth" });
    expect(page(t)).toBe("insertDiagram");
    expect(t.getEffects()).toEqual([
      { type: "search-diagrams", query: "", seq: 1, delayMs: 0 },
      { type: "search-diagrams", query: "auth", seq: 2, delayMs: 180 },
    ]);
  });

  it("highlights the first hit when the answer arrives, so Enter right after typing acts on it", () => {
    const second = { ...hit("auth"), snapshotId: "s2" };
    const t = onInsertDiagram([hit("auth"), second]);
    expect(t.getState().nav.value).toBe("s1");

    // A highlight the author moved onto a hit that is still there stays put.
    t.send({ type: "highlight-moved", value: "s2" })
      .send({ type: "query-typed", query: "a" })
      .send({ type: "diagrams-found", seq: 2, hits: [hit("auth"), second] });
    expect(t.getState().nav.value).toBe("s2");
  });

  it("inserts on Enter, rather than going to the diagram, and closes once it lands", () => {
    const t = onInsertDiagram().send({
      type: "diagram-picked",
      hit: hit("auth"),
    });
    expect(t.getState().open).toBe(true);

    t.send({ type: "diagram-inserted", landed: true });
    expect(t.getState()).toMatchObject({ open: false, working: false });
    expect(t.getEffects()).toEqual([
      {
        type: "insert-diagram",
        target: { diagramId: "auth", snapshotId: "s1", source: "snapshot" },
      },
      { type: "wait-for-spinner", delayMs: 150 },
      { type: "report-success" },
    ]);
  });

  it("inserts a Thumbnail Diagram hit's drawing on Enter, highlighted as soon as it is found", () => {
    const t = onInsertDiagram([thumbnailHit, hit("auth")]);
    expect(t.getState().nav.value).not.toBe(
      onInsertDiagram([hit("auth")]).getState().nav.value
    );

    t.send({ type: "diagram-picked", hit: thumbnailHit });
    expect(t.getEffects()[0]).toEqual({
      type: "insert-diagram",
      target: { source: "thumbnail-diagram", thumbnailId: "t1" },
    });
  });

  it("ignores a second Enter while an insert is in flight, and stays up at the shape cap", () => {
    const t = onInsertDiagram()
      .send({ type: "diagram-picked", hit: hit("auth") })
      .send({ type: "diagram-picked", hit: hit("auth") })
      .send({ type: "diagram-inserted", landed: false });
    expect(t.getState()).toMatchObject({ open: true, working: false });
    expect(
      t.getEffects().filter((e) => e.type === "insert-diagram")
    ).toHaveLength(1);
  });

  it("stays up and says why when the drawing is empty or can't be fetched", () => {
    const t = onInsertDiagram()
      .send({ type: "diagram-picked", hit: hit("auth") })
      .send({ type: "diagram-insert-failed", reason: "empty" })
      .send({ type: "diagram-picked", hit: hit("auth") })
      .send({ type: "diagram-insert-failed", reason: "request-failed" });
    expect(t.getState()).toMatchObject({ open: true, working: false });
    expect(t.getEffects().filter((e) => e.type === "report-error")).toEqual([
      { type: "report-error", message: "That diagram is empty" },
      { type: "report-error", message: "Couldn't insert that diagram" },
    ]);
  });

  it("leaves the diagram search meaning go to", () => {
    const t = tester()
      .send(summoned("diagrams"))
      .resetExec()
      .send({ type: "diagram-picked", hit: hit("auth") });
    expect(t.getEffects().map((e) => e.type)).toEqual(["go-to-diagram"]);
  });
});

describe("the root list in an editor with no Diagram of its own", () => {
  // The thumbnail editor edits a Thumbnail Diagram, which has no snapshots,
  // no name and no tuned camera (ADR 0060, mattpocock/personal-wiki#1041).
  const DIAGRAM_ONLY = [
    "preserve-snapshot",
    "restore-head",
    "copy-contents",
    "rename-diagram",
    "new-diagram",
    "recentre-diagram",
  ];
  const rootIds = (hostsDiagram: boolean) =>
    selectRootActions(
      tester().send(summoned(null, { hostsDiagram })).getState()
    ).map((a) => a.id);

  it("leaves out every action on the Diagram", () => {
    for (const id of DIAGRAM_ONLY) expect(rootIds(false)).not.toContain(id);
  });

  it("keeps the inserts and diagram search", () => {
    expect(rootIds(false)).toEqual(
      expect.arrayContaining([
        "insert-icon",
        "insert-component",
        "insert-diagram",
        "go-to-diagram",
      ])
    );
  });

  it("the playground, which has a Diagram, still lists them all", () => {
    expect(rootIds(true)).toEqual(expect.arrayContaining(DIAGRAM_ONLY));
  });
});
