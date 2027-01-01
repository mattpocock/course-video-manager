import {
  atom,
  computed,
  createShapeId,
  type Editor,
  type TLShapeId,
} from "tldraw";
import type { DiagramLayoutStore } from "@/packages/planning-diagram/diagram-layout-store";
import { deriveArrows } from "@/packages/planning-diagram/arrows";
import {
  computeDrift,
  type DriftReport,
} from "@/packages/planning-diagram/drift";
import type { AmbiguityFlag } from "@/packages/planning-diagram/flags";
import {
  DEFAULT_PRIORITY,
  isLessonPriority,
  type PlanningGoal,
  type PlanningStore,
} from "@/packages/planning-diagram/store";
import { lessonPriorityIn } from "@/packages/planning-diagram/lesson-priority";
import type {
  PlanningDeleteRequest,
  PlanningDeleteVia,
  PlanningRuntime,
} from "./planning-runtime-api";
import {
  goalBoxes,
  lessonBoxes,
  readAmbiguityFlags,
  readCanvasFacts,
} from "./canvas-facts";
import { canvasFlags } from "./canvas-flags";
import { drawGoalArrow } from "./goal-arrow";
import {
  GOAL_BOX_HEIGHT,
  GOAL_BOX_WIDTH,
  LEARNING_GOAL_SHAPE_TYPE,
  isLearningGoalShape,
} from "./learning-goal-shape-type";
import {
  createDescriptionVisibility,
  type DescriptionVisibility,
} from "./goal-descriptions";
import { LESSON_SHAPE_TYPE, isLessonShape } from "./lesson-shape-type";
import { attachLessonBoxUpkeep } from "./lesson-box-upkeep";
import { attachArrowBends } from "./goal-arrow-bends";
import { takeOffBoxesOfGoneRows as takeOffGoneBoxes } from "./gone-row-boxes";
import {
  createLessonDeletion,
  removeBoxesFreeingLessonGoals,
} from "./lesson-deletion";
import { createLessonOrdering } from "./lesson-ordering";
import {
  boxSizesHolding,
  createLessonPlacing,
  relabelSavedLessons,
} from "./lesson-placement";
import type { LessonVideos } from "./lesson-videos";
import { keepLessonBoxesBehind } from "./lesson-layer";
import { attachLessonMembership } from "./lesson-membership";
import {
  columnLayout,
  layeredLayout,
  lessonSpots,
  type Rect,
} from "./planning-layout";
import { writeTrayDeletion } from "./tray-deletions";
import { replayLessonChanges, writeLessonChanges } from "./lesson-history";
import { attachPlanningSync, isMidGesture } from "./planning-sync";
import { attachGoalSwap } from "./goal-swap";
import { sectionColourName, type SectionColourName } from "./section-colours";
import {
  attachBoxSaving,
  goalBoxShapeId,
  lessonBoxShapeId,
  lineageOf,
  placeBoxes,
} from "./box-layout";

const SPACING = {
  columnGap: 140,
  rowGap: 28,
  boxWidth: GOAL_BOX_WIDTH,
  boxHeight: GOAL_BOX_HEIGHT,
};

export type {
  PlanningDeleteRequest,
  PlanningDeleteVia,
  PlanningRuntime,
} from "./planning-runtime-api";

export function createPlanningRuntime(
  editor: Editor,
  deps: {
    store: PlanningStore;
    onLoopRefused: (description: string) => void;
    onDeleteRequested: (request: PlanningDeleteRequest) => void;
    onLessonDeleteRefused: (message: string) => void;
    descriptions?: DescriptionVisibility;
    videos: LessonVideos;
    diagramLayout: DiagramLayoutStore;
  }
): PlanningRuntime {
  const { store } = deps;
  const descriptions = deps.descriptions ?? createDescriptionVisibility();
  const editingDescription = atom<TLShapeId | null>(
    "planning-diagram: editing description",
    null
  );
  const state = atom("planning-diagram: store", store.getState());
  const facts = computed("planning-diagram: canvas facts", () =>
    readCanvasFacts(editor)
  );
  let settled: DriftReport<TLShapeId> | null = null;
  const drift = computed("planning-diagram: drift", () => {
    if (settled && isMidGesture(editor)) return settled;
    settled = computeDrift(facts.get(), state.get());
    return settled;
  });
  let settledFlags: AmbiguityFlag[] | null = null;
  const ambiguityFlags = computed("planning-diagram: ambiguity flags", () => {
    if (settledFlags && isMidGesture(editor)) return settledFlags;
    settledFlags = readAmbiguityFlags(editor, state.get());
    return settledFlags;
  });
  const flags = computed("planning-diagram: flags", () =>
    canvasFlags(state.get(), facts.get().arrows)
  );
  const { diagramLayout } = deps;
  const layoutChanged = atom("planning-diagram: layout changed", 0);
  const boxSaving = attachBoxSaving(editor, {
    state: () => store.getState(),
    diagramLayout,
  });
  const unsubscribe = store.subscribe(() => {
    const relabelled = relabelSavedLessons(editor, store.savedLessonId);
    if (relabelled.length > 0) boxSaving.resave(relabelled);
    state.set(store.getState());
    editor.timers.requestAnimationFrame(() => takeOffBoxesOfGoneRows());
  });
  const arrowBends = attachArrowBends(editor, {
    state: () => store.getState(),
    diagramLayout,
  });
  const stopAdoptingLayout = diagramLayout.subscribe(() => {
    layoutChanged.update((n) => n + 1);
    boxSaving.quietly(() =>
      membership.withoutDropping(() =>
        placeBoxes(editor, store.getState(), diagramLayout)
      )
    );
    arrowBends.adoptSaved();
  });
  const sectionColours = computed("planning-diagram: section colours", () => {
    layoutChanged.get();
    return Object.fromEntries(
      state.get().sections.flatMap((section) => {
        const colour = diagramLayout.colour(lineageOf(section));
        return colour ? [[section.id, colour]] : [];
      })
    ) satisfies Record<string, SectionColourName>;
  });
  const freeBoxId = (id: TLShapeId) =>
    editor.getShape(id) ? createShapeId() : id;

  const goal = (goalId: string) =>
    state.get().goals.find((g) => g.id === goalId);
  const lesson = (lessonId: string) =>
    state.get().lessons.find((l) => l.id === lessonId);
  const boxOf = (goalId: string) =>
    goalBoxes(editor).find((box) => box.props.goalId === goalId);

  const placedHeight = (goalId: string) => boxOf(goalId)?.props.h;

  const onceBoxesFit = (run: () => void) =>
    editor.timers.requestAnimationFrame(() =>
      editor.timers.requestAnimationFrame(run)
    );

  const moveBoxesQuietly = (
    positions: Map<string, { x: number; y: number }>
  ) => {
    const updates = goalBoxes(editor).flatMap((box) => {
      const at = positions.get(box.props.goalId);
      if (!at) return [];
      const inParent = editor.getPointInParentSpace(box, at);
      return [{ id: box.id, type: box.type, x: inParent.x, y: inParent.y }];
    });
    if (updates.length === 0) return;
    membership.withoutDropping(() =>
      editor.run(() => editor.updateShapes(updates), { history: "ignore" })
    );
  };

  const layeredPositions = () => {
    const { goals, dependencies, sections } = state.get();
    const sectionOrder = sections.map((s) => s.id);
    const rank = (sectionId: string | null) =>
      sectionId === null ? -1 : sectionOrder.indexOf(sectionId);
    const ordered = [...goals].sort(
      (a, b) => rank(a.sectionId) - rank(b.sectionId)
    );
    return {
      ordered,
      positions: layeredLayout(ordered, dependencies, SPACING, placedHeight),
    };
  };

  const describeLoop = (loop: readonly string[]) =>
    loop.map((goalId) => goal(goalId)?.title ?? "(untitled)").join(" → ");

  const createBox = (target: PlanningGoal, at: { x: number; y: number }) => {
    const id = freeBoxId(goalBoxShapeId(target));
    editor.createShape({
      id,
      type: LEARNING_GOAL_SHAPE_TYPE,
      x: at.x,
      y: at.y,
      props: {
        goalId: target.id,
        seenTitle: target.title,
        sectionId: target.sectionId ?? "",
        priority: target.priority,
        w: GOAL_BOX_WIDTH,
        h: GOAL_BOX_HEIGHT,
      },
    });
    return id;
  };

  const missingArrows = () =>
    deriveArrows(readCanvasFacts(editor), state.get()).missing;

  const drawArrowsOf = (goalIds: ReadonlySet<string>) => {
    for (const dependency of missingArrows()) {
      if (
        goalIds.has(dependency.prerequisiteId) ||
        goalIds.has(dependency.dependentId)
      )
        drawGoalArrow(editor, dependency);
    }
  };

  const liveBoxes = (shapeIds: readonly TLShapeId[]) => {
    const boxes = shapeIds.flatMap((shapeId) => {
      const shape = editor.getShape(shapeId);
      if (!isLearningGoalShape(shape)) return [];
      const live = goal(shape.props.goalId);
      return live ? [{ shape, live }] : [];
    });
    editor.run(
      () =>
        editor.updateShapes(
          boxes.map(({ shape, live }) => ({
            id: shape.id,
            type: LEARNING_GOAL_SHAPE_TYPE,
            props: {
              sectionId: live.sectionId ?? "",
              priority: live.priority,
            },
          }))
        ),
      { history: "ignore" }
    );
    return boxes.map(({ shape }) => shape);
  };

  const unplacedGoals = (goalIds: readonly string[]) =>
    goalIds.flatMap((goalId) => {
      const target = goal(goalId);
      return target && !boxOf(goalId) ? [target] : [];
    });

  const viewportSpot = () => {
    const centre = editor.getViewportPageBounds().center;
    return {
      x: centre.x - GOAL_BOX_WIDTH / 2,
      y: centre.y - GOAL_BOX_HEIGHT / 2,
    };
  };

  const rightOfContent = () => {
    const bounds = editor.getCurrentPageBounds();
    return bounds
      ? { x: bounds.maxX + SPACING.columnGap, y: bounds.minY }
      : viewportSpot();
  };

  const acknowledgeRename = (shapeId: TLShapeId) => {
    const shape = editor.getShape(shapeId);
    if (!isLearningGoalShape(shape)) return;
    const live = goal(shape.props.goalId);
    if (!live) return;
    editor.run(
      () =>
        editor.updateShape({
          id: shape.id,
          type: LEARNING_GOAL_SHAPE_TYPE,
          props: { seenTitle: live.title, sectionId: live.sectionId ?? "" },
        }),
      { history: "ignore" }
    );
  };

  const asRect = (shapeId: TLShapeId): Rect[] => {
    const bounds = editor.getShapePageBounds(shapeId);
    return bounds
      ? [{ x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h }]
      : [];
  };

  const sectionGoalsBounds = (sectionId: string): Rect | null => {
    const rects = goalBoxes(editor)
      .filter((box) => goal(box.props.goalId)?.sectionId === sectionId)
      .flatMap((box) => asRect(box.id));
    if (rects.length === 0) return null;
    const minX = Math.min(...rects.map((r) => r.x));
    const minY = Math.min(...rects.map((r) => r.y));
    const maxX = Math.max(...rects.map((r) => r.x + r.w));
    const maxY = Math.max(...rects.map((r) => r.y + r.h));
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  };

  let disposed = false;
  const takeOffBoxesOfGoneRows = () => {
    if (disposed || replaying || isMidGesture(editor)) return;
    takeOffGoneBoxes(editor, store.getState(), (run) =>
      boxSaving.quietly(() => membership.withoutDropping(run))
    );
  };

  const stopLayering = keepLessonBoxesBehind(editor);
  const lessonBoxUpkeep = attachLessonBoxUpkeep(editor, state);

  const removeFromDiagram = (shapeIds: readonly TLShapeId[]) =>
    removeBoxesFreeingLessonGoals(editor, store, shapeIds);
  const lessonDeletion = createLessonDeletion(editor, {
    store,
    videos: deps.videos,
    removeFromDiagram,
    deleteRest: (shapeIds) =>
      deps.onDeleteRequested(deletionRequest(shapeIds, "delete")),
    onRefused: deps.onLessonDeleteRefused,
  });

  let replaying = false;
  const membership = attachLessonMembership(editor, {
    store,
    replaying: () => replaying,
    goalsRelabelled: (shapeIds) => boxSaving.resave(shapeIds),
  });
  const sync = attachPlanningSync(editor, {
    store,
    onCycleRefused: (loop) => deps.onLoopRefused(describeLoop(loop)),
    onEraseGoals: (shapeIds) =>
      deps.onDeleteRequested(deletionRequest(shapeIds, "erase")),
  });
  const stopReplayingLessonChanges = replayLessonChanges(editor, {
    replaying: () => replaying,
    restoreGoalLessons: (changes) => membership.restoreGoalLessons(changes),
    restoreLessonPriority: (lessonId, priority) => {
      if (lesson(lessonId)) store.setLessonPriority(lessonId, priority);
    },
  });

  const goalSwap = attachGoalSwap(editor, {
    store,
    diagramLayout,
    arrowBends,
    replaying: () => replaying,
    quietly: (run) => membership.withoutDropping(run),
  });

  const deletionRequest = (
    shapeIds: readonly TLShapeId[],
    via: PlanningDeleteVia
  ): PlanningDeleteRequest => {
    const goals = shapeIds.flatMap((shapeId) => {
      const shape = editor.getShape(shapeId);
      if (!isLearningGoalShape(shape)) return [];
      const live = goal(shape.props.goalId);
      return live ? [{ goalId: live.id, title: live.title }] : [];
    });
    return { shapeIds: [...shapeIds], goals, via };
  };

  return {
    store,
    state,
    drift,
    ambiguityFlags,
    flags,
    sectionColours,
    descriptions,
    videos: deps.videos,
    lessonBoxUpkeep,
    lessonDeletion,
    editingDescription,
    editDescription(shapeId) {
      editingDescription.set(shapeId);
      editor.select(shapeId);
      editor.setEditingShape(shapeId);
    },
    stopEditingDescription() {
      editingDescription.set(null);
    },
    setDescription(goalId, description) {
      const current = goal(goalId);
      const next = description.trim();
      if (!current || next === (current.description ?? "")) return;
      store.setGoalDescription(goalId, next);
    },
    colourOf: (sectionId) =>
      sectionId === null
        ? null
        : sectionColourName(
            sectionColours.get(),
            state.get().sections.map((s) => s.id),
            sectionId
          ),
    setSectionColour(sectionId, colour) {
      const section = state.get().sections.find((s) => s.id === sectionId);
      if (!section) return;
      diagramLayout.setColour(
        { lineageId: lineageOf(section), id: section.id },
        colour
      );
    },
    goal,
    lesson,
    renameLesson(lessonId, value) {
      const title = value.trim();
      const current = lesson(lessonId);
      if (!current || title === "" || title === current.title) return;
      store.renameLesson(lessonId, title);
      lessonBoxUpkeep.followLessons();
    },
    moveLesson(lessonId, direction) {
      store.moveLesson(lessonId, direction);
    },
    ...createLessonOrdering(store, state),
    addLesson(sectionId, title) {
      store.addLesson({ sectionId, title });
    },
    ...createLessonPlacing(editor, {
      store,
      lesson,
      unplacedGoals: () => drift.get().unplacedGoals,
      createGoalBox: createBox,
      drawArrowsOf,
      moveBoxesQuietly,
      placedHeight,
      onceBoxesFit,
      videoCount: (lessonId) => deps.videos.of(lessonId).length,
    }),
    placeMissingLessons() {
      const missing = drift.get().unplacedLessons;
      if (missing.length === 0) return;
      editor.markHistoryStoppingPoint("planning: place missing lessons");
      const sizeOf = boxSizesHolding(
        editor,
        state.get().goals,
        (lessonId) => deps.videos.of(lessonId).length
      );
      const spots = lessonSpots(missing, {
        size: sizeOf,
        gap: SPACING.columnGap / 2,
        freeSpace: rightOfContent(),
        sectionGoals: sectionGoalsBounds,
        occupied: editor
          .getCurrentPageShapes()
          .filter((shape) => shape.type !== "arrow")
          .flatMap((shape) => asRect(shape.id)),
      });
      editor.run(() => {
        const ids = missing.map((target) => {
          const id = freeBoxId(lessonBoxShapeId(target));
          const at = spots.get(target.id) ?? viewportSpot();
          editor.createShape({
            id,
            type: LESSON_SHAPE_TYPE,
            x: at.x,
            y: at.y,
            props: {
              lessonId: target.id,
              seenTitle: target.title,
              sectionId: target.sectionId,
              ...sizeOf(target.id),
            },
          });
          return id;
        });
        editor.select(...ids);
      });
      editor.zoomToSelection({ animation: { duration: 300 } });
    },
    describeLoop,
    acknowledgeRename,
    acknowledgeAllRenames() {
      for (const renamed of drift.get().renamedBoxes) {
        acknowledgeRename(renamed.shapeId);
      }
    },
    removeFromDiagram,
    setPriority(shapeIds, priority) {
      const lessonChanges = isLessonPriority(priority)
        ? shapeIds.flatMap((shapeId) => {
            const shape = editor.getShape(shapeId);
            const target = isLessonShape(shape)
              ? lesson(shape.props.lessonId)
              : undefined;
            const before = target?.priority ?? DEFAULT_PRIORITY;
            if (
              !target ||
              lessonPriorityIn(state.get(), target.id)?.priorityFromGoals ||
              before === priority ||
              !isLessonPriority(before)
            )
              return [];
            return [{ lessonId: target.id, before, after: priority }];
          })
        : [];
      const boxes = liveBoxes(shapeIds);
      if (boxes.length === 0 && lessonChanges.length === 0) return;
      editor.markHistoryStoppingPoint("planning: set priority");
      if (lessonChanges.length > 0) {
        const changed = lessonChanges.filter(
          (c) => store.setLessonPriority(c.lessonId, c.after).ok
        );
        writeLessonChanges(editor, {
          goalLessons: [],
          lessonPriorities: changed,
        });
      }
      editor.updateShapes(
        boxes.map((box) => ({
          id: box.id,
          type: LEARNING_GOAL_SHAPE_TYPE,
          props: { priority },
        }))
      );
    },
    canSwapGoals: (shapeIds) => goalSwap.pairOf(shapeIds) !== null,
    swapGoals: (shapeIds) => goalSwap.swap(shapeIds),
    unplace(shapeIds) {
      editor.markHistoryStoppingPoint("planning: remove from diagram");
      sync.unplace(() => editor.deleteShapes([...shapeIds]));
    },
    placeGoal(goalId, at) {
      const target = goal(goalId);
      if (!target || boxOf(goalId)) return;
      editor.markHistoryStoppingPoint("planning: place goal");
      editor.run(() => {
        const id = createBox(target, at ?? viewportSpot());
        drawArrowsOf(new Set([goalId]));
        editor.select(id);
      });
    },
    placeMissingGoals() {
      const missing = drift.get().unplacedGoals;
      if (missing.length === 0) return;
      editor.markHistoryStoppingPoint("planning: place missing goals");
      const missingIds = missing.map((g) => g.id);
      const origin = rightOfContent();
      const positions = columnLayout(missingIds, origin, SPACING);
      membership.withoutDropping(() =>
        editor.run(() => {
          const ids = missing.map((target) =>
            createBox(target, positions.get(target.id) ?? viewportSpot())
          );
          drawArrowsOf(new Set(missing.map((target) => target.id)));
          editor.select(...ids);
        })
      );
      onceBoxesFit(() => {
        moveBoxesQuietly(
          columnLayout(missingIds, origin, SPACING, placedHeight)
        );
        editor.zoomToSelection({ animation: { duration: 300 } });
      });
    },
    createGoal(at) {
      const added = store.addGoal({ title: "New learning goal" });
      sync.adoptNewGoal(added.goal.id);
      editor.markHistoryStoppingPoint("planning: new goal");
      const id = createBox(added.goal, at ?? viewportSpot());
      editor.select(id);
      editor.setEditingShape(id);
      return id;
    },
    addSection(section) {
      store.addSection(section);
    },
    moveSection(sectionId, direction) {
      store.moveSection(sectionId, direction);
    },
    renameSection(sectionId, title) {
      store.renameSection(sectionId, title);
    },
    layOutEverything() {
      const { ordered, positions } = layeredPositions();
      membership.withoutDropping(() =>
        editor.run(
          () => {
            for (const target of ordered) {
              if (boxOf(target.id)) continue;
              createBox(target, positions.get(target.id) ?? { x: 0, y: 0 });
            }
            for (const dependency of missingArrows()) {
              drawGoalArrow(editor, dependency);
            }
          },
          { history: "ignore" }
        )
      );
      editor.zoomToFit();
    },
    tidyLayout() {
      const { positions } = layeredPositions();
      const boxed = new Set(lessonBoxes(editor).map((l) => l.props.lessonId));
      const updates = goalBoxes(editor).flatMap((box) => {
        const lessonId = goal(box.props.goalId)?.lessonId ?? "";
        const at = !boxed.has(lessonId) && positions.get(box.props.goalId);
        return at ? [{ id: box.id, type: box.type, x: at.x, y: at.y }] : [];
      });
      if (updates.length === 0) return;
      editor.markHistoryStoppingPoint("planning: tidy layout");
      membership.withoutDropping(() => editor.updateShapes(updates));
      editor.zoomToFit({ animation: { duration: 250 } });
    },
    deletionRequest,
    approveDeletion(request) {
      sync.confirmGoalDeletion(request.goals.map((g) => g.goalId));
    },
    requestDeletion(shapeIds) {
      lessonDeletion.ask(shapeIds);
    },
    requestUnplacedDeletion(goalIds) {
      const goals = unplacedGoals(goalIds);
      if (goals.length === 0) return;
      deps.onDeleteRequested({
        via: "tray",
        shapeIds: [],
        goals: goals.map((g) => ({ goalId: g.id, title: g.title })),
      });
    },
    deleteUnplacedGoals(goalIds) {
      const goals = unplacedGoals(goalIds);
      if (goals.length === 0) return;
      editor.markHistoryStoppingPoint("planning: delete unplaced goals");
      writeTrayDeletion(editor, goals);
      for (const target of goals) store.deleteGoal(target.id);
    },
    replay(run) {
      replaying = true;
      try {
        sync.replay(run);
      } finally {
        replaying = false;
      }
    },
    dispose() {
      disposed = true;
      stopAdoptingLayout();
      arrowBends.dispose();
      boxSaving.dispose();
      stopReplayingLessonChanges();
      goalSwap.dispose();
      membership.dispose();
      lessonBoxUpkeep.dispose();
      lessonDeletion.dispose();
      stopLayering();
      sync.dispose();
      unsubscribe();
    },
  };
}
