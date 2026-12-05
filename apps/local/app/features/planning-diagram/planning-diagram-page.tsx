import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  loadSnapshot,
  useValue,
  type Editor,
  type TLComponents,
  type TLUiEventSource,
  type TLUiOverrides,
} from "tldraw";
import { ArrowLeft, Bot, Command, FlaskConical } from "lucide-react";
import { toast } from "@/components/ui/toast";
import { DiagramEditor } from "@/features/diagrams/diagram-editor";
import { goToUrl } from "@/features/diagrams/palette/go-to-url";
import type { PaletteHandlers } from "@/features/diagrams/palette/use-palette";
import {
  PlaygroundStatusProvider,
  type PlaygroundStatus,
} from "@/features/diagrams/playground-status";
import { useEffectStore, useSelector } from "@/hooks/effect-store";
import { log } from "@/packages/log";
import { randomInt } from "@/packages/random";
import { createDatabasePlanningStore } from "@/packages/planning-diagram/database-store";
import type { PlanningSeed } from "@/packages/planning-diagram/store";
import { toastStaleWrite } from "@/lib/stale-write-toast";
import { DriftOverlay } from "./drift-overlay";
import { LearningGoalShapeUtil } from "./learning-goal-shape";
import { PlanningRuntimeProvider } from "./planning-context";
import { PlanningContextMenu } from "./planning-context-menu";
import { PlanningDeleteDialog } from "./planning-delete-dialog";
import { PlanningDevPanel } from "./planning-dev-panel";
import {
  createInitialPlanningPageState,
  planningPageReducer,
} from "./planning-page-reducer";
import { planningPaletteCommands } from "./planning-palette";
import {
  autosaveCanvas,
  forgetPlanningState,
  localPlanningSlot,
  readSavedCanvas,
} from "./planning-persistence";
import {
  createPlanningRuntime,
  type PlanningRuntime,
} from "./planning-runtime";
import {
  planningGoalDatabase,
  type PlanningDraft,
} from "./planning-goal-database";
import { GOAL_DRAG_TYPE, PlanningTray } from "./planning-tray";
import { simulateAgentEdit, type AgentEditKind } from "./simulate-agent-edit";
import { GOAL_BOX_HEIGHT, GOAL_BOX_WIDTH } from "./learning-goal-shape-type";

const PLANNING_SHAPE_UTILS = [LearningGoalShapeUtil];

const COMPONENTS: TLComponents = {
  ContextMenu: PlanningContextMenu,
  OnTheCanvas: DriftOverlay,
  PageMenu: null,
};

const STATUS: PlaygroundStatus = {
  reportError: (message) => toast.error(message),
  reportSuccess: () => {},
};

type DeleteAction = "delete";
type HistoryAction = "undo" | "redo";

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

export function PlanningDiagramPage({
  courseId,
  courseName,
  seed,
  draft,
  revalidate,
}: {
  courseId: string;
  courseName: string;
  seed: PlanningSeed;
  draft: PlanningDraft | null;
  revalidate: () => void;
}) {
  const revalidateRef = useRef(revalidate);
  revalidateRef.current = revalidate;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [store] = useState(() =>
    createDatabasePlanningStore({
      seed,
      slot: localPlanningSlot(courseId, seed),
      tabId: crypto.randomUUID(),
      newId: () => crypto.randomUUID(),
      database: planningGoalDatabase(courseId, () => draftRef.current),
      onRefused: toastStaleWrite,
      onFailed: (error) => {
        log.error("Couldn't save a learning goal edit", error);
        toast.error(
          "Couldn't save that learning goal edit. Showing the saved goals."
        );
      },
      revalidate: () => revalidateRef.current(),
    })
  );
  useEffect(() => store.listen(), [store]);
  useEffect(() => store.adoptGoals(seed), [store, seed]);
  const [runtime, setRuntime] = useState<PlanningRuntime | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const runtimeRef = useRef<PlanningRuntime | null>(null);
  const originalActions = useRef<
    Partial<Record<DeleteAction, (source: TLUiEventSource) => void>>
  >({});
  const activityId = useRef(0);

  const page = useEffectStore(
    planningPageReducer,
    createInitialPlanningPageState,
    {
      "erase-shapes": (_state, { request }) => {
        const editor = editorRef.current;
        if (!editor) return;
        runtimeRef.current?.approveDeletion(request);
        editor.markHistoryStoppingPoint("planning: erase");
        editor.deleteShapes(request.shapeIds);
      },
      "unplace-shapes": (_state, { request }) => {
        runtimeRef.current?.unplace(request.shapeIds);
      },
      "delete-unplaced-goals": (_state, { request }) => {
        runtimeRef.current?.deleteUnplacedGoals(
          request.goals.map((goal) => goal.goalId)
        );
      },
      "run-delete-action": (_state, { action, request }) => {
        const editor = editorRef.current;
        if (!editor) return;
        runtimeRef.current?.approveDeletion(request);
        editor.select(...request.shapeIds);
        originalActions.current[action]?.("kbd");
      },
    }
  );
  const deleteRequest = useSelector(page, (s) => s.deleteRequest);
  const devPanelOpen = useSelector(page, (s) => s.devPanelOpen);
  const agentActivity = useSelector(page, (s) => s.agentActivity);
  const { dispatch } = page;

  const overrides = useMemo<TLUiOverrides>(
    () => ({
      actions(editor, actions) {
        for (const via of ["delete"] as const) {
          const original = actions[via];
          if (!original) continue;
          originalActions.current[via] = (source) =>
            void original.onSelect(source);
          actions[via] = {
            ...original,
            onSelect: (source) => {
              const current = runtimeRef.current;
              if (!current) return original.onSelect(source);
              dispatch({
                type: "delete-requested",
                request: current.deletionRequest(
                  editor.getSelectedShapeIds(),
                  via
                ),
              });
            },
          };
        }
        for (const name of ["undo", "redo"] satisfies HistoryAction[]) {
          const original = actions[name];
          if (!original) continue;
          actions[name] = {
            ...original,
            onSelect: (source) => {
              const current = runtimeRef.current;
              if (!current) return original.onSelect(source);
              current.replay(() => void original.onSelect(source));
            },
          };
        }
        return actions;
      },
    }),
    [dispatch]
  );

  const handleMount = useCallback(
    (editor: Editor) => {
      editorRef.current = editor;
      const saved = readSavedCanvas(courseId);
      let restored = false;
      if (saved) {
        try {
          loadSnapshot(editor.store, { document: saved });
          restored = true;
        } catch (error) {
          log.error("Couldn't load the saved Planning Diagram", error);
          toast.error(
            "Couldn't load this browser's saved diagram, so it starts afresh."
          );
        }
      }
      const created = createPlanningRuntime(editor, {
        store,
        onLoopRefused: (loop) =>
          toast.error(`Not linked: that arrow would close a loop. ${loop}`),
        onDeleteRequested: (request) =>
          dispatch({ type: "delete-requested", request }),
      });
      if (restored) editor.zoomToFit();
      else created.layOutEverything();
      editor.clearHistory();
      runtimeRef.current = created;
      setRuntime(created);
      const stopSaving = autosaveCanvas(editor, courseId);
      return () => {
        stopSaving();
        created.dispose();
        runtimeRef.current = null;
        editorRef.current = null;
        setRuntime(null);
      };
    },
    [courseId, store, dispatch]
  );

  const paletteHandlers = useMemo<PaletteHandlers>(
    () => ({
      diagram: null,
      keysFrom: "canvas",
      onInsertSource: null,
      savesComponents: false,
      onGoToDiagram: (target) => {
        window.open(goToUrl(target), "_blank", "noopener");
      },
      hostCommands: () => {
        const editor = editorRef.current;
        const current = runtimeRef.current;
        return editor && current
          ? planningPaletteCommands(editor, current)
          : [];
      },
    }),
    []
  );

  const simulate = (kind: AgentEditKind) => {
    const description = simulateAgentEdit(store, kind, randomInt);
    activityId.current += 1;
    dispatch({
      type: "agent-edit-simulated",
      id: activityId.current,
      description: description ?? "Nothing to do that to",
    });
  };

  const reseed = () => {
    forgetPlanningState(courseId);
    window.location.reload();
  };

  return (
    <PlaygroundStatusProvider value={STATUS}>
      <PlanningRuntimeProvider value={runtime}>
        <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
          <PlanningHeader
            courseId={courseId}
            courseName={courseName}
            runtime={runtime}
            devPanelOpen={devPanelOpen}
            onToggleDevPanel={() => dispatch({ type: "dev-panel-toggled" })}
          />
          <div className="flex min-h-0 flex-1">
            {runtime && <PlanningTray runtime={runtime} />}
            <div
              className="relative min-w-0 flex-1"
              onDragOverCapture={(e) => {
                if (e.dataTransfer.types.includes(GOAL_DRAG_TYPE))
                  e.preventDefault();
              }}
              onDropCapture={(e) => {
                const goalId = e.dataTransfer.getData(GOAL_DRAG_TYPE);
                const editor = editorRef.current;
                if (!goalId || !editor || !runtime) return;
                e.preventDefault();
                e.stopPropagation();
                const point = editor.screenToPage({
                  x: e.clientX,
                  y: e.clientY,
                });
                runtime.placeGoal(goalId, {
                  x: point.x - GOAL_BOX_WIDTH / 2,
                  y: point.y - GOAL_BOX_HEIGHT / 2,
                });
              }}
            >
              <DiagramEditor
                onMount={handleMount}
                paletteHandlers={paletteHandlers}
                components={COMPONENTS}
                extraShapeUtils={PLANNING_SHAPE_UTILS}
                overrides={overrides}
              >
                {runtime && devPanelOpen && (
                  <PlanningDevPanel
                    activity={agentActivity}
                    onSimulate={simulate}
                    onReseed={reseed}
                    onClose={() => dispatch({ type: "dev-panel-toggled" })}
                  />
                )}
              </DiagramEditor>
            </div>
          </div>
        </div>
        <PlanningDeleteDialog
          request={deleteRequest}
          onUnplace={() => dispatch({ type: "unplace-chosen" })}
          onConfirm={() => dispatch({ type: "delete-confirmed" })}
          onCancel={() => dispatch({ type: "delete-cancelled" })}
        />
      </PlanningRuntimeProvider>
    </PlaygroundStatusProvider>
  );
}

function PlanningHeader({
  courseId,
  courseName,
  runtime,
  devPanelOpen,
  onToggleDevPanel,
}: {
  courseId: string;
  courseName: string;
  runtime: PlanningRuntime | null;
  devPanelOpen: boolean;
  onToggleDevPanel: () => void;
}) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-zinc-800 px-3">
      <Link
        to={`/courses/${courseId}`}
        className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
      >
        <ArrowLeft className="size-4" />
        <span className="max-w-48 truncate">{courseName}</span>
      </Link>
      <span className="text-zinc-700">/</span>
      <h1 className="text-sm font-semibold">Planning diagram</h1>
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
        <FlaskConical className="size-3" />
        Prototype
      </span>
      {runtime && <DriftSummary runtime={runtime} />}
      <span className="ml-auto hidden items-center gap-1 text-xs text-zinc-500 lg:inline-flex">
        <Command className="size-3" />K on the canvas for fixes
      </span>
      <button
        type="button"
        onClick={onToggleDevPanel}
        className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs ${
          devPanelOpen
            ? "border-violet-400/60 bg-violet-500/15 text-violet-200"
            : "border-zinc-700 text-zinc-300 hover:bg-zinc-800"
        }`}
      >
        <Bot className="size-3.5" />
        Dev panel
      </button>
    </header>
  );
}

function DriftSummary({ runtime }: { runtime: PlanningRuntime }) {
  const counts = useValue(
    "planning-diagram: drift summary",
    () => {
      const drift = runtime.drift.get();
      const { goals, dependencies } = runtime.state.get();
      return {
        goals: goals.length,
        dependencies: dependencies.length,
        unplaced: drift.unplacedGoals.length,
        ghosts: drift.ghostDependencies.length,
        invalid: drift.invalidArrows.length + drift.deletedGoalBoxes.length,
        renamed: drift.renamedBoxes.length,
      };
    },
    [runtime]
  );
  const chips = [
    {
      n: counts.unplaced,
      label: "unplaced",
      tone: "text-sky-300 bg-sky-500/10",
    },
    {
      n: counts.ghosts,
      label: "missing arrows",
      tone: "text-zinc-200 bg-zinc-500/15",
    },
    { n: counts.invalid, label: "invalid", tone: "text-red-300 bg-red-500/15" },
    {
      n: counts.renamed,
      label: "renamed",
      tone: "text-amber-300 bg-amber-500/15",
    },
  ].filter((chip) => chip.n > 0);
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="text-zinc-500 tabular-nums">
        {plural(counts.goals, "goal")} ·{" "}
        {plural(counts.dependencies, "dependency", "dependencies")}
      </span>
      {chips.map((chip) => (
        <span
          key={chip.label}
          className={`rounded-full px-2 py-0.5 font-medium tabular-nums ${chip.tone}`}
        >
          {chip.n} {chip.label}
        </span>
      ))}
    </div>
  );
}
