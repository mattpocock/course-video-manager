import { beforeAll, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react/pure";
import { createMemoryRouter, RouterProvider } from "react-router";
import {
  createShapeId,
  getSnapshot,
  loadSnapshot,
  toRichText,
  type Editor,
  type TLContent,
  type TLShapeId,
} from "tldraw";
import { LearningGoalShapeUtil } from "@/features/planning-diagram/learning-goal-shape";
import { DiagramEditor } from "./diagram-editor";
import {
  documentWithoutForeignShapes,
  foreignShapeRules,
} from "./foreign-shapes";
import { PlaygroundStatusProvider } from "./playground-status";

const status = { reportError: () => {}, reportSuccess: () => {} };
const PLANNING_UTILS = [LearningGoalShapeUtil];

let plain: Editor;
let planning: Editor;

beforeAll(async () => {
  const editors = await new Promise<[Editor, Editor]>((resolve) => {
    let first: Editor | null = null;
    let second: Editor | null = null;
    const settle = () => {
      if (first && second) resolve([first, second]);
    };
    const router = createMemoryRouter(
      [
        {
          id: "root",
          path: "/",
          loader: () => ({ tldrawLicenseKey: undefined }),
          HydrateFallback: () => null,
          element: (
            <PlaygroundStatusProvider value={status}>
              <div style={{ position: "fixed", inset: "0 50% 0 0" }}>
                <DiagramEditor
                  onMount={(editor) => {
                    first = editor;
                    settle();
                  }}
                  paletteHandlers={null}
                />
              </div>
              <div style={{ position: "fixed", inset: "0 0 0 50%" }}>
                <DiagramEditor
                  onMount={(editor) => {
                    second = editor;
                    settle();
                  }}
                  paletteHandlers={null}
                  extraShapeUtils={PLANNING_UTILS}
                />
              </div>
            </PlaygroundStatusProvider>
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
  });
  [plain, planning] = editors;

  const box = (id: TLShapeId, x: number, title: string) =>
    planning.createShape({
      id,
      type: "cvm-learning-goal",
      x,
      y: 0,
      props: {
        goalId: `goal-${x}`,
        seenTitle: title,
        sectionId: "section-1",
        w: 260,
        h: 112,
      },
    });
  const from = createShapeId("from");
  const to = createShapeId("to");
  const arrow = createShapeId("arrow");
  box(from, 0, "Read a synthetic annotation");
  box(to, 500, "Write a synthetic generic");
  planning.createShape({ id: arrow, type: "arrow", x: 130, y: 56 });
  const binding = (toId: TLShapeId, terminal: "start" | "end") => ({
    type: "arrow" as const,
    fromId: arrow,
    toId,
    props: {
      terminal,
      normalizedAnchor: { x: 0.5, y: 0.5 },
      isExact: false,
      isPrecise: false,
      snap: "none" as const,
    },
  });
  planning.createBindings([binding(from, "start"), binding(to, "end")]);
});

const copyFromPlanning = (): TLContent => {
  const content = planning.getContentFromCurrentPage([
    ...planning.getCurrentPageShapeIds(),
  ]);
  if (!content) throw new Error("nothing to copy");
  return content;
};

const clearPlain = () =>
  plain.deleteShapes([...plain.getCurrentPageShapeIds()]);

describe("a learning-goal box outside a Planning Diagram", () => {
  it("pastes into an ordinary Diagram as a plain labelled box, its arrow still bound", async () => {
    clearPlain();

    await plain.putExternalContent({
      type: "tldraw",
      content: copyFromPlanning(),
      point: { x: 0, y: 0 },
    });

    const shapes = plain.getCurrentPageShapes();
    const boxes = shapes.filter((shape) => shape.type === "geo");
    expect(boxes.map((box) => box.props)).toEqual([
      expect.objectContaining({
        geo: "rectangle",
        w: 260,
        h: 112,
        richText: toRichText("Read a synthetic annotation"),
      }),
      expect.objectContaining({
        richText: toRichText("Write a synthetic generic"),
      }),
    ]);
    const arrow = shapes.find((shape) => shape.type === "arrow");
    if (!arrow) throw new Error("the arrow didn't paste");
    expect(
      plain
        .getBindingsFromShape(arrow, "arrow")
        .map((binding) => plain.getShape(binding.toId)?.type)
    ).toEqual(["geo", "geo"]);
  });

  it("leaves the ordinary Diagram's document loadable", async () => {
    clearPlain();
    await plain.putExternalContent({
      type: "tldraw",
      content: copyFromPlanning(),
      point: { x: 0, y: 0 },
    });
    const saved = getSnapshot(plain.store).document;

    clearPlain();
    loadSnapshot(plain.store, { document: saved });

    expect(plain.getCurrentPageShapes()).toHaveLength(3);
  });

  it("is left out, with its arrow's bindings, when no box can stand in for it", async () => {
    clearPlain();
    const content = copyFromPlanning();
    const olderGeo = {
      ...content,
      schema: {
        schemaVersion: 2 as const,
        sequences: {
          ...("sequences" in content.schema ? content.schema.sequences : {}),
          "com.tldraw.shape.geo": 0,
        },
      },
    };

    await plain.putExternalContent({
      type: "tldraw",
      content: olderGeo,
      point: { x: 0, y: 0 },
    });

    const [arrow, ...rest] = plain.getCurrentPageShapes();
    expect(rest).toEqual([]);
    expect(arrow?.type).toBe("arrow");
    if (arrow) expect(plain.getBindingsFromShape(arrow, "arrow")).toEqual([]);
  });

  it("loads a saved document that holds one, which would otherwise fail whole", () => {
    const document = getSnapshot(planning.store).document;
    clearPlain();

    expect(() => loadSnapshot(plain.store, { document })).toThrow();
    loadSnapshot(plain.store, {
      document: documentWithoutForeignShapes(
        document,
        foreignShapeRules(plain)
      ),
    });

    expect(
      plain
        .getCurrentPageShapes()
        .map((shape) => shape.type)
        .sort()
    ).toEqual(["arrow", "geo", "geo"]);
  });
});
