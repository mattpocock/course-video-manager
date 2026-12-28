import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  type Editor,
  type TLComponents,
  type TLUiEventSource,
  type TLUiOverrides,
} from "tldraw";
import { ArrowLeft } from "lucide-react";
import { toast, toastError } from "@/components/ui/toast";
import { DiagramEditor } from "@/features/diagrams/diagram-editor";
import { goToUrl } from "@/features/diagrams/palette/go-to-url";
import type { PaletteHandlers } from "@/features/diagrams/palette/use-palette";
import {
  PlaygroundStatusProvider,
  type PlaygroundStatus,
} from "@/features/diagrams/playground-status";
import { useEffectStore, useSelector } from "@/hooks/effect-store";
import { log } from "@/packages/log";
import { createDatabasePlanningStore } from "@/packages/planning-diagram/database-store";
import {
  createPlanningDocumentStore,
  type PlanningDocument,
  type PlanningDocumentStore,
  type SavedPlanningDocument,
} from "@/packages/planning-diagram/document-store";
import type {
  PlanningSeed,
  PlanningState,
} from "@/packages/planning-diagram/store";
import {
  createDiagramLayoutStore,
  type SavedLayoutRow,
} from "@/packages/planning-diagram/diagram-layout-store";
import { toastStaleWrite } from "@/lib/stale-write-toast";
import { DriftOverlay } from "./drift-overlay";
import { LearningGoalShapeUtil } from "./learning-goal-shape";
import { askBeforeCuttingLessonBoxes, useLessonBoxCutAsks } from "./lesson-cut";
import { LessonDeleteDialog } from "./lesson-delete-dialog";
import { LessonShapeUtil } from "./lesson-shape";
import {
  PlanningCourseProvider,
  PlanningRuntimeProvider,
} from "./planning-context";
import { PlanningContextMenu } from "./planning-context-menu";
import { usePlanningGoalLinkFocus } from "./planning-goal-link-focus";
import { PlanningDeleteDialog } from "./planning-delete-dialog";
import {
  createInitialPlanningPageState,
  planningPageReducer,
} from "./planning-page-reducer";
import { planningPaletteCommands } from "./planning-palette";
import { legacyBoxLayout } from "./box-layout";
import {
  autosaveCanvas,
  forgetReadLegacyStorage,
  importLegacy,
  loadPlacedCanvas,
  planningDocumentDatabase,
  diagramLayoutDatabase,
  readCanvasDocument,
  readLegacyStorage,
} from "./planning-persistence";
import {
  PlanningLegacyImportDialog,
  LEGACY_IMPORT_ACTION,
} from "./planning-legacy-import-dialog";
import {
  readLegacyData,
  type LegacyData,
  type LegacyImportDiff,
} from "./legacy-import";
import {
  createPlanningRuntime,
  type PlanningRuntime,
} from "./planning-runtime";
import {
  planningGoalDatabase,
  type PlanningDraft,
} from "./planning-goal-database";
import {
  GOAL_DRAG_TYPE,
  LESSON_DRAG_TYPE,
  PlanningTray,
} from "./planning-tray";
import { createTrayFolding } from "./tray-folding";
import { createDescriptionVisibility } from "./goal-descriptions";
import {
  addLessonVideo,
  createLessonVideos,
  type VideosByLesson,
} from "./lesson-videos";
import { PlanningAddVideoDialog } from "./planning-add-video-dialog";
import { GOAL_BOX_HEIGHT, GOAL_BOX_WIDTH } from "./learning-goal-shape-type";
import { BranchBar } from "@/features/branch-bar/branch-bar";
import { withBranch } from "@/features/branch-bar/branch-param";

const READ_ONLY_PLACEMENTS = { write: async () => {} };
const READ_ONLY_DOCUMENT = {
  save: async (_document: unknown, rev: number) => ({ ok: true as const, rev }),
};

const PLANNING_SHAPE_UTILS = [LessonShapeUtil, LearningGoalShapeUtil];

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

const toastLoopRefused = (loop: string | undefined) =>
  toast.error(
    `Not linked: that arrow would close a loop.${loop ? ` ${loop}` : ""}`
  );

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

export function PlanningDiagramPage({
  courseId,
  courseName,
  seed,
  videos,
  draft,
  diagram,
  diagramLayout,
  revalidate,
  branchParam = null,
  readOnly = false,
}: {
  courseId: string;
  courseName: string;
  seed: PlanningSeed;
  videos: VideosByLesson;
  draft: PlanningDraft | null;
  diagram: SavedPlanningDocument;
  diagramLayout: readonly SavedLayoutRow[];
  revalidate: () => void;
  branchParam?: string | null;
  readOnly?: boolean;
}) {
  const revalidateRef = useRef(revalidate);
  revalidateRef.current = revalidate;
  const videosRef = useRef(videos);
  videosRef.current = videos;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const runtimeRef = useRef<PlanningRuntime | null>(null);
  const folding = useMemo(() => createTrayFolding(courseId), [courseId]);
  const descriptions = useMemo(
    () => createDescriptionVisibility(courseId),
    [courseId]
  );
  const [store] = useState(() =>
    createDatabasePlanningStore({
      seed,
      newId: () => crypto.randomUUID(),
      database: planningGoalDatabase(
        courseId,
        () => draftRef.current,
        branchParam
      ),
      onRefused: toastStaleWrite,
      onLoopRefused: (loop) =>
        toastLoopRefused(runtimeRef.current?.describeLoop(loop)),
      onFailed: (error) => {
        log.error("Couldn't save a learning goal edit", error);
        toast.error(
          "Couldn't save that learning goal edit. Showing the saved goals."
        );
      },
      revalidate: () => revalidateRef.current(),
    })
  );
  useEffect(() => store.adoptDatabase(seed), [store, seed]);
  const [layoutStore] = useState(() =>
    createDiagramLayoutStore({
      saved: diagramLayout,
      database: readOnly
        ? READ_ONLY_PLACEMENTS
        : diagramLayoutDatabase(courseId),
      onFailed: (error) => {
        log.error("Couldn't save a box's position", error);
        toast.error("Couldn't save where that box is.");
      },
    })
  );
  useEffect(
    () => layoutStore.adoptDatabase(diagramLayout),
    [layoutStore, diagramLayout]
  );
  const diagramRef = useRef(diagram);
  diagramRef.current = diagram;
  const documentsRef = useRef<PlanningDocumentStore | null>(null);
  useEffect(() => documentsRef.current?.adoptDatabase(diagram), [diagram]);
  const [runtime, setRuntime] = useState<PlanningRuntime | null>(null);
  const editorRef = useRef<Editor | null>(null);
  usePlanningGoalLinkFocus(runtime, () => editorRef.current);
  const originalActions = useRef<
    Partial<Record<DeleteAction, (source: TLUiEventSource) => void>>
  >({});
  const copySelection = useRef<((source: TLUiEventSource) => void) | null>(
    null
  );
  useLessonBoxCutAsks(editorRef, runtimeRef, copySelection);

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
      "add-video": (_state, { lessonId, title }, send) => {
        void addLessonVideo(lessonId, title).then(
          (answer) =>
            send(
              answer.ok
                ? { type: "add-video-saved", lessonId, video: answer.video }
                : { type: "add-video-refused", message: answer.refused }
            ),
          (error: unknown) => send({ type: "add-video-failed", error })
        );
      },
      "show-added-video": (_state, { lessonId, video }) => {
        lessonVideos.add(lessonId, video);
        revalidateRef.current();
      },
      "toast-add-video-refused": (_state, { message }) => {
        toast.error(message);
      },
      "toast-add-video-failed": (_state, { error }) => {
        toastError(error, "Couldn't add the Video.");
      },
      "import-legacy": (_state, { diff, legacy }, send) => {
        void importedLegacy(diff, legacy).then(
          (saved) => send({ type: saved ? "import-saved" : "import-failed" }),
          (error: unknown) => {
            log.error("Couldn't save this browser's diagram", error);
            toast.error(
              "Couldn't save this browser's diagram. It's still in this browser."
            );
            send({ type: "import-failed" });
          }
        );
      },
    }
  );
  const deleteRequest = useSelector(page, (s) => s.deleteRequest);
  const importDiff = useSelector(page, (s) => s.importDiff);
  const importing = useSelector(page, (s) => s.importing);
  const addVideo = useSelector(page, (s) => s.addVideo);
  const { dispatch } = page;
  const [lessonVideos] = useState(() =>
    createLessonVideos(videos, ({ lessonId, title }) => {
      const savedId = store.savedLessonId(lessonId);
      dispatch({
        type: "add-video-requested",
        lessonId: savedId,
        title,
        lessonSaved:
          savedId !== lessonId || Object.hasOwn(videosRef.current, lessonId),
      });
    })
  );
  useEffect(() => lessonVideos.adopt(videos), [lessonVideos, videos]);

  useEffect(() => {
    dispatch({
      type: "legacy-read",
      legacy: readLegacyData(readLegacyStorage(courseId)),
    });
  }, [courseId, dispatch]);

  const openLegacyImport = useCallback(async () => {
    const documents = documentsRef.current;
    documents?.flush();
    await Promise.all([store.settled(), documents?.settled()]);
    const { goals, dependencies } = store.getState();
    dispatch({
      type: "import-opened",
      database: {
        goals,
        dependencies,
        layoutSaved: (documents?.rev() ?? diagramRef.current.rev) > 0,
      },
    });
  }, [store, dispatch]);
  const openLegacyImportRef = useRef(openLegacyImport);
  openLegacyImportRef.current = openLegacyImport;

  async function importedLegacy(
    diff: LegacyImportDiff,
    legacy: LegacyData
  ): Promise<boolean> {
    const documents = documentsRef.current;
    documents?.flush();
    await documents?.settled();
    const layout = legacyLayout(diff.request.document, store.getState());
    const answer = await importLegacy(
      courseId,
      {
        ...diff.request,
        document: layout.notesAndDrawings,
        rev: documents?.rev() ?? diagramRef.current.rev,
      },
      branchParam
    );
    if (!answer.ok) {
      toastStaleWrite(answer.refused);
      revalidateRef.current();
      return false;
    }
    forgetReadLegacyStorage(courseId, legacy);
    for (const { box, spot } of layout.diagramLayout)
      layoutStore.place(box, spot);
    if (answer.rev !== null && layout.notesAndDrawings) {
      documents?.adoptDatabase({
        document: layout.notesAndDrawings,
        rev: answer.rev,
      });
    }
    revalidateRef.current();
    const left = leftUnsaved(
      answer,
      (loop) => runtimeRef.current?.describeLoop(loop) ?? ""
    );
    if (left.length === 0) toast.success("Saved this browser's diagram.");
    else toast.warning(`Saved this browser's diagram. ${left.join(" ")}`);
    return true;
  }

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
              current.requestDeletion(editor.getSelectedShapeIds());
            },
          };
        }
        askBeforeCuttingLessonBoxes(
          editor,
          actions,
          () => runtimeRef.current,
          copySelection
        );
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
      const startRuntime = () => {
        const created = createPlanningRuntime(editor, {
          store,
          onLoopRefused: toastLoopRefused,
          onDeleteRequested: (request) =>
            dispatch({ type: "delete-requested", request }),
          onLessonDeleteRefused: (message) => toast.error(message),
          descriptions,
          videos: lessonVideos,
          diagramLayout: layoutStore,
        });
        runtimeRef.current = created;
        setRuntime(created);
      };
      let firstLoad = true;
      const documents = createPlanningDocumentStore({
        saved: diagramRef.current,
        read: () => readCanvasDocument(editor),
        apply: (document) => {
          const running = runtimeRef.current;
          running?.dispose();
          try {
            loadPlacedCanvas(editor, document, store.getState(), layoutStore);
          } catch (error) {
            log.error("Couldn't load the saved Planning Diagram", error);
            toast.error("Couldn't load the saved Planning Diagram.");
          }
          editor.clearHistory();
          if (firstLoad) editor.zoomToFit();
          if (running) startRuntime();
        },
        database: readOnly
          ? READ_ONLY_DOCUMENT
          : planningDocumentDatabase(courseId),
        onRefused: toastStaleWrite,
        onFailed: (error) => {
          log.error("Couldn't save the Planning Diagram", error);
          toast.error("Couldn't save the Planning Diagram's layout.");
        },
        revalidate: () => revalidateRef.current(),
      });
      firstLoad = false;
      documentsRef.current = documents;
      if (!diagramRef.current.document) {
        loadPlacedCanvas(editor, null, store.getState(), layoutStore);
      }
      startRuntime();
      editor.clearHistory();
      if (readOnly) editor.updateInstanceState({ isReadonly: true });
      const stopSaving = readOnly
        ? () => {}
        : autosaveCanvas(editor, documents, layoutStore);
      return () => {
        stopSaving();
        documents.dispose();
        documentsRef.current = null;
        runtimeRef.current?.dispose();
        runtimeRef.current = null;
        editorRef.current = null;
        setRuntime(null);
      };
    },
    [
      courseId,
      store,
      layoutStore,
      dispatch,
      descriptions,
      lessonVideos,
      readOnly,
    ]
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
        if (!editor || !current) return [];
        const commands = planningPaletteCommands(current, folding);
        return page.getSnapshot().legacy
          ? [
              ...commands,
              {
                id: "save-browser-diagram",
                label: LEGACY_IMPORT_ACTION,
                hint: "Move the arrows and layout this browser still holds into the database, after showing what changes",
                icon: "database-zap",
                run: () => void openLegacyImportRef.current(),
              },
            ]
          : commands;
      },
    }),
    [page, folding]
  );

  return (
    <PlaygroundStatusProvider value={STATUS}>
      <PlanningRuntimeProvider value={runtime}>
        <PlanningCourseProvider value={courseId}>
          <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
            <PlanningHeader
              courseId={courseId}
              courseName={courseName}
              branchParam={branchParam}
            />
            <div className="flex min-h-0 flex-1">
              {runtime && <PlanningTray runtime={runtime} folding={folding} />}
              <div
                className="relative min-w-0 flex-1"
                onDragOverCapture={(e) => {
                  const { types } = e.dataTransfer;
                  if (
                    types.includes(GOAL_DRAG_TYPE) ||
                    types.includes(LESSON_DRAG_TYPE)
                  )
                    e.preventDefault();
                }}
                onDropCapture={(e) => {
                  const goalId = e.dataTransfer.getData(GOAL_DRAG_TYPE);
                  const lessonId = e.dataTransfer.getData(LESSON_DRAG_TYPE);
                  const editor = editorRef.current;
                  if ((!goalId && !lessonId) || !editor || !runtime) return;
                  if (readOnly) return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (lessonId) {
                    runtime.dropLessonOnCanvas(lessonId, {
                      x: e.clientX,
                      y: e.clientY,
                    });
                    return;
                  }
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
                />
              </div>
            </div>
          </div>
          <PlanningDeleteDialog
            request={deleteRequest}
            onUnplace={() => dispatch({ type: "unplace-chosen" })}
            onConfirm={() => dispatch({ type: "delete-confirmed" })}
            onCancel={() => dispatch({ type: "delete-cancelled" })}
          />
          <PlanningAddVideoDialog
            request={addVideo}
            lessonTitle={
              (addVideo && runtime?.lesson(addVideo.lessonId)?.title) ?? ""
            }
            onConfirm={(title) =>
              dispatch({ type: "add-video-confirmed", title })
            }
            onCancel={() => dispatch({ type: "add-video-cancelled" })}
          />
          <LessonDeleteDialog />
          <PlanningLegacyImportDialog
            diff={importDiff}
            saving={importing}
            onConfirm={() => dispatch({ type: "import-confirmed" })}
            onCancel={() => dispatch({ type: "import-cancelled" })}
          />
        </PlanningCourseProvider>
      </PlanningRuntimeProvider>
    </PlaygroundStatusProvider>
  );
}

function PlanningHeader({
  courseId,
  courseName,
  branchParam,
}: {
  courseId: string;
  courseName: string;
  branchParam: string | null;
}) {
  return (
    <>
      <BranchBar
        address={{ kind: "course", courseId, param: branchParam }}
        className="dark"
      />
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-zinc-800 px-3">
        <Link
          to={withBranch(`/courses/${courseId}`, branchParam)}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
        >
          <ArrowLeft className="size-4" />
          <span className="max-w-48 truncate">{courseName}</span>
        </Link>
        <span className="text-zinc-700">/</span>
        <h1 className="text-sm font-semibold">Planning diagram</h1>
      </header>
    </>
  );
}

function legacyLayout(
  document: PlanningDocument | null,
  state: PlanningState
): Pick<ReturnType<typeof legacyBoxLayout>, "diagramLayout"> & {
  notesAndDrawings: PlanningDocument | null;
} {
  return document
    ? legacyBoxLayout(document, state)
    : { notesAndDrawings: null, diagramLayout: [] };
}

function leftUnsaved(
  answer: {
    refusedLoops: readonly (readonly string[])[];
    notImported: readonly unknown[];
  },
  describe: (loop: readonly string[]) => string
): string[] {
  return [
    ...answer.refusedLoops.map(
      (loop) => `Not saved, it would close a loop: ${describe(loop)}`
    ),
    ...(answer.notImported.length > 0
      ? [
          `${plural(answer.notImported.length, "dependency", "dependencies")} not saved: a goal changed elsewhere.`,
        ]
      : []),
  ];
}
