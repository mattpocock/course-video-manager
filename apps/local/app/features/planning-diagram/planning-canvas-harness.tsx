import { useState } from "react";
import { beforeAll, expect } from "vitest";
import { render } from "vitest-browser-react/pure";
import { createMemoryRouter, RouterProvider } from "react-router";
import type { Editor, TLComponents, TLShapeId } from "tldraw";
import { DiagramEditor } from "@/features/diagrams/diagram-editor";
import { PlaygroundStatusProvider } from "@/features/diagrams/playground-status";
import {
  createInMemoryPlanningStore,
  type PlanningSeed,
  type PlanningStore,
} from "@/packages/planning-diagram/store";
import { goalBoxes } from "./canvas-facts";
import { DriftOverlay } from "./drift-overlay";
import type { DescriptionVisibility } from "./goal-descriptions";
import { LearningGoalShapeUtil } from "./learning-goal-shape";
import { LessonDeleteDialog } from "./lesson-delete-dialog";
import { LessonShapeUtil } from "./lesson-shape";
import {
  createLessonVideos,
  type AddVideoRequest,
  type LessonVideos,
  type VideosByLesson,
} from "./lesson-videos";
import type { PlanningDocument } from "@/packages/planning-diagram/document-store";
import { PlanningRuntimeProvider } from "./planning-context";
import { loadPlacedCanvas } from "./planning-persistence";
import {
  createDiagramLayoutStore,
  type DiagramLayoutStore,
} from "@/packages/planning-diagram/diagram-layout-store";
import { PlanningContextMenu } from "./planning-context-menu";
import {
  createPlanningRuntime,
  type PlanningDeleteRequest,
  type PlanningRuntime,
} from "./planning-runtime";

const status = { reportError: () => {}, reportSuccess: () => {} };
const UTILS = [LessonShapeUtil, LearningGoalShapeUtil];
const COMPONENTS: TLComponents = {
  ContextMenu: PlanningContextMenu,
  OnTheCanvas: DriftOverlay,
};

export const seed: PlanningSeed = {
  sections: [
    { id: "section-1", title: "Synthetic Section" },
    { id: "section-2", title: "Second Synthetic Section" },
  ],
  lessons: [
    {
      id: "lesson-of-section-1",
      sectionId: "section-1",
      title: "Synthetic Lesson",
    },
  ],
  goals: [
    {
      id: "a",
      lessonId: "lesson-of-section-1",
      sectionId: "section-1",
      title: "Read a synthetic annotation",
      priority: 2,
    },
    {
      id: "b",
      lessonId: "lesson-of-section-1",
      sectionId: "section-1",
      title: "Write a synthetic generic",
      priority: 2,
    },
    {
      id: "c",
      lessonId: "lesson-of-section-1",
      sectionId: "section-1",
      title: "Infer a synthetic return",
      priority: 2,
    },
  ],
  dependencies: [{ prerequisiteId: "a", dependentId: "b" }],
};

export let editor: Editor;
let showRuntime: (runtime: PlanningRuntime | null) => void = () => {};
export let runtime: PlanningRuntime | null = null;
export let loops: string[] = [];
export let deleteRequests: PlanningDeleteRequest[] = [];
export let addVideoRequests: AddVideoRequest[] = [];
export let lessonVideos: LessonVideos = createLessonVideos({}, () => {});

function Host({ onMount }: { onMount: (editor: Editor) => void }) {
  const [current, setCurrent] = useState<PlanningRuntime | null>(null);
  showRuntime = setCurrent;
  return (
    <PlanningRuntimeProvider value={current}>
      <DiagramEditor
        onMount={onMount}
        paletteHandlers={null}
        components={COMPONENTS}
        extraShapeUtils={UTILS}
      />
      <LessonDeleteDialog />
    </PlanningRuntimeProvider>
  );
}

export function mountPlanningCanvas() {
  beforeAll(async () => {
    editor = await new Promise<Editor>((resolve) => {
      const router = createMemoryRouter(
        [
          {
            id: "root",
            path: "/",
            loader: () => ({ tldrawLicenseKey: undefined }),
            HydrateFallback: () => null,
            element: (
              <PlaygroundStatusProvider value={status}>
                <div style={{ position: "fixed", inset: 0 }}>
                  <Host onMount={resolve} />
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
  });
}

export const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

export const cameraSettled = () =>
  expect.poll(() => editor.getCameraState()).toBe("idle");

export const nextId = () => `new-${++ids}`;
let ids = 0;
let lastLayout: DiagramLayoutStore | null = null;
const inMemoryLayout = () =>
  createDiagramLayoutStore({
    saved: [],
    database: { write: () => Promise.resolve() },
    onFailed: (error) => {
      throw error;
    },
    delayMs: 0,
  });

export async function openDiagram(): Promise<PlanningStore> {
  return openDiagramOn(createInMemoryPlanningStore(seed, { newId: nextId }));
}

export async function openDiagramOn<Store extends PlanningStore>(
  store: Store,
  options: {
    descriptions?: DescriptionVisibility;
    videos?: VideosByLesson;
    document?: PlanningDocument;
    diagramLayout?: DiagramLayoutStore;
  } = {}
): Promise<Store> {
  editor.menus.clearOpenMenus();
  runtime?.dispose();
  editor.run(() => editor.deleteShapes([...editor.getCurrentPageShapeIds()]), {
    history: "ignore",
  });
  const diagramLayout =
    options.diagramLayout ??
    (options.document ? lastLayout : null) ??
    inMemoryLayout();
  lastLayout = diagramLayout;
  loadPlacedCanvas(
    editor,
    options.document ?? null,
    store.getState(),
    diagramLayout
  );
  loops = [];
  deleteRequests = [];
  addVideoRequests = [];
  lessonVideos = createLessonVideos(options.videos ?? {}, (request) =>
    addVideoRequests.push(request)
  );
  runtime = createPlanningRuntime(editor, {
    store,
    onLoopRefused: (loop) => loops.push(loop),
    onDeleteRequested: (request) => deleteRequests.push(request),
    onLessonDeleteRefused: () => {},
    descriptions: options.descriptions,
    videos: lessonVideos,
    diagramLayout,
  });
  if (!options.document && !options.diagramLayout) runtime.layOutEverything();
  editor.clearHistory();
  showRuntime(runtime);
  await nextFrame();
  return store;
}

export const boxOf = (goalId: string) => {
  const box = goalBoxes(editor).find((b) => b.props.goalId === goalId);
  if (!box) throw new Error(`no box for ${goalId}`);
  return box;
};

export const centreOf = (shapeId: TLShapeId) => {
  const bounds = editor.getShapePageBounds(shapeId);
  if (!bounds) throw new Error("no bounds");
  return bounds.center;
};

export const pointer = (
  name: "pointer_down" | "pointer_move" | "pointer_up",
  at: { x: number; y: number },
  modifiers: { altKey?: boolean } = {}
) => {
  const screen = editor.pageToScreen(at);
  editor.dispatch({
    type: "pointer",
    target: "canvas",
    name,
    point: { x: screen.x, y: screen.y, z: 0.5 },
    pointerId: 1,
    button: 0,
    isPen: false,
    shiftKey: false,
    altKey: modifiers.altKey ?? false,
    ctrlKey: false,
    metaKey: false,
    accelKey: false,
  });
};

export async function drawArrow(fromGoal: string, toGoal: string) {
  const from = centreOf(boxOf(fromGoal).id);
  const to = centreOf(boxOf(toGoal).id);
  editor.setCurrentTool("arrow");
  pointer("pointer_down", from);
  pointer("pointer_move", { x: (from.x + to.x) / 2, y: from.y + 40 });
  pointer("pointer_move", to);
  pointer("pointer_up", to);
  await nextFrame();
  await nextFrame();
}

export const arrowCount = () =>
  editor.getCurrentPageShapes().filter((shape) => shape.type === "arrow")
    .length;
