import {
  atom,
  computed,
  createShapeId,
  type Editor,
  type TLShapeId,
} from "tldraw";
import {
  computeDrift,
  type DriftReport,
} from "@/packages/planning-diagram/drift";
import type { AmbiguityFlag } from "@/packages/planning-diagram/flags";
import {
  DEFAULT_PRIORITY,
  isLessonPriority,
  type LearningGoalDependency,
  type PlanningGoal,
  type PlanningStore,
} from "@/packages/planning-diagram/store";
import type {
  PlanningDeleteRequest,
  PlanningDeleteVia,
  PlanningRuntime,
} from "./planning-runtime-api";
import { goalBoxes, readAmbiguityFlags, readCanvasFacts } from "./canvas-facts";
import { canvasFlags } from "./canvas-flags";
import { createLessonDependencySync } from "./lesson-dependency-sync";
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
import {
  LESSON_BOX_HEIGHT,
  LESSON_BOX_WIDTH,
  LESSON_SHAPE_TYPE,
  isLessonShape,
} from "./lesson-shape-type";
import { attachLessonBoxUpkeep } from "./lesson-box-upkeep";
import { createLessonDeletion } from "./lesson-deletion";
import { placeLessonWithGoals, relabelSavedLessons } from "./lesson-placement";
import type { LessonVideos } from "./lesson-videos";
import { keepLessonBoxesBehind } from "./lesson-layer";
import { attachLessonMembership } from "./lesson-membership";
import { moveGoalsIntoLessons } from "./move-goals-into-lessons";
import {
  columnLayout,
  layeredLayout,
  lessonSpots,
  type Rect,
} from "./planning-layout";
import { writeTrayDeletion } from "./tray-deletions";
import { replayLessonChanges, writeLessonChanges } from "./lesson-history";
import { attachPlanningSync, isMidGesture } from "./planning-sync";
import {
  readSectionColours,
  sectionColourName,
  writeSectionColour,
} from "./section-colours";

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
  }
): PlanningRuntime {
  const { store } = deps;
  const descriptions = deps.descriptions ?? createDescriptionVisibility();
  const editingDescription = atom<TLShapeId | null>(
    "planning-diagram: editing description",
    null
  );
  const state = atom("planning-diagram: store", store.getState());
  const unsubscribe = store.subscribe(() => {
    relabelSavedLessons(editor, store.savedLessonId);
    state.set(store.getState());
  });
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
  const lessonDependencySync = createLessonDependencySync(store, state);
  const sectionColours = computed("planning-diagram: section colours", () =>
    readSectionColours(editor)
  );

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
      return at ? [{ id: box.id, type: box.type, x: at.x, y: at.y }] : [];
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

  const createBoundArrow = (dependency: LearningGoalDependency) => {
    const from = boxOf(dependency.prerequisiteId);
    const to = boxOf(dependency.dependentId);
    if (!from || !to) return;
    const a = editor.getShapePageBounds(from)?.center;
    const b = editor.getShapePageBounds(to)?.center;
    if (!a || !b) return;
    const id = createShapeId();
    editor.createShape({
      id,
      type: "arrow",
      x: a.x,
      y: a.y,
      props: { start: { x: 0, y: 0 }, end: { x: b.x - a.x, y: b.y - a.y } },
    });
    const binding = (toId: TLShapeId, terminal: "start" | "end") => ({
      type: "arrow" as const,
      fromId: id,
      toId,
      props: {
        terminal,
        normalizedAnchor: { x: 0.5, y: 0.5 },
        isExact: false,
        isPrecise: false,
        snap: "none" as const,
      },
    });
    editor.createBindings([binding(from.id, "start"), binding(to.id, "end")]);
  };

  const createBox = (target: PlanningGoal, at: { x: number; y: number }) => {
    const id = createShapeId();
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

  const drawArrowsOf = (goalIds: ReadonlySet<string>) => {
    for (const dependency of drift.get().ghostDependencies) {
      if (
        goalIds.has(dependency.prerequisiteId) ||
        goalIds.has(dependency.dependentId)
      )
        createBoundArrow(dependency);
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

  const stopLayering = keepLessonBoxesBehind(editor);
  const lessonBoxUpkeep = attachLessonBoxUpkeep(editor, state);

  const removeFromDiagram = (shapeIds: readonly TLShapeId[]) => {
    editor.markHistoryStoppingPoint("planning: remove from diagram");
    editor.deleteShapes([...shapeIds]);
  };
  const lessonDeletion = createLessonDeletion(editor, {
    store,
    videos: deps.videos,
    removeFromDiagram,
    onRefused: deps.onLessonDeleteRefused,
  });

  const sync = attachPlanningSync(editor, {
    store,
    onCycleRefused: (loop) => deps.onLoopRefused(describeLoop(loop)),
    onEraseGoals: (shapeIds) =>
      deps.onDeleteRequested(deletionRequest(shapeIds, "erase")),
  });
  let replaying = false;
  const membership = attachLessonMembership(editor, {
    store,
    replaying: () => replaying,
  });
  const stopReplayingLessonChanges = replayLessonChanges(editor, {
    replaying: () => replaying,
    restoreGoalLessons: (changes) => membership.restoreGoalLessons(changes),
    restoreLessonPriority: (lessonId, priority) => {
      if (lesson(lessonId)) store.setLessonPriority(lessonId, priority);
    },
  });

  const deletionRequest = (
    shapeIds: readonly TLShapeId[],
    via: PlanningDeleteVia
  ): PlanningDeleteRequest => {
    const goals = [...editor.getShapeAndDescendantIds([...shapeIds])].flatMap(
      (shapeId) => {
        const shape = editor.getShape(shapeId);
        if (!isLearningGoalShape(shape)) return [];
        const live = goal(shape.props.goalId);
        return live ? [{ goalId: live.id, title: live.title }] : [];
      }
    );
    return { shapeIds: [...shapeIds], goals, via };
  };

  return {
    store,
    state,
    drift,
    ambiguityFlags,
    flags,
    lessonDependencySync,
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
    setSectionColour: (sectionId, colour) =>
      writeSectionColour(editor, sectionId, colour),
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
    moveLessonToSection(lessonId, sectionId) {
      store.moveLessonToSection(lessonId, sectionId);
    },
    addLesson(sectionId, title) {
      store.addLesson({ sectionId, title });
    },
    placeLesson(lessonId, at) {
      const target = lesson(lessonId);
      if (target)
        placeLessonWithGoals(editor, target, drift.get().unplacedGoals, at, {
          createGoalBox: createBox,
          drawArrowsOf,
          moveGoalBoxesQuietly: moveBoxesQuietly,
          placedHeight,
          onceBoxesFit,
        });
    },
    placeMissingLessons() {
      const missing = drift.get().unplacedLessons;
      if (missing.length === 0) return;
      editor.markHistoryStoppingPoint("planning: place missing lessons");
      const spots = lessonSpots(missing, {
        size: { w: LESSON_BOX_WIDTH, h: LESSON_BOX_HEIGHT },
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
          const id = createShapeId();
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
              w: LESSON_BOX_WIDTH,
              h: LESSON_BOX_HEIGHT,
            },
          });
          return id;
        });
        editor.select(...ids);
      });
      editor.zoomToSelection({ animation: { duration: 300 } });
    },
    moveGoalsIntoLessons() {
      membership.withoutDropping(() =>
        moveGoalsIntoLessons(editor, ambiguityFlags.get())
      );
    },
    describeLoop,
    acknowledgeRename,
    acknowledgeAllRenames() {
      for (const renamed of drift.get().renamedBoxes) {
        acknowledgeRename(renamed.shapeId);
      }
    },
    removeFromDiagram,
    restoreBox(shapeId) {
      const shape = editor.getShape(shapeId);
      if (!isLearningGoalShape(shape)) return;
      const restored = store.restoreGoal({
        id: shape.props.goalId,
        lessonId: null,
        sectionId: shape.props.sectionId || null,
        title: shape.props.seenTitle,
        priority: shape.props.priority,
      });
      if (!restored.ok) return;
      const loops = [...restored.refusedLoops];
      for (const arrow of readCanvasFacts(editor).arrows) {
        if (
          arrow.prerequisiteId !== shape.props.goalId &&
          arrow.dependentId !== shape.props.goalId
        ) {
          continue;
        }
        const result = store.addDependency(arrow);
        if (!result.ok && result.reason === "cycle") loops.push(result.loop);
      }
      const described = new Set(loops.map(describeLoop));
      for (const loop of described) deps.onLoopRefused(loop);
    },
    restoreArrow(arrowId) {
      const arrow = readCanvasFacts(editor).arrows.find(
        (a) => a.arrowId === arrowId
      );
      if (!arrow) return;
      const result = store.addDependency(arrow);
      if (!result.ok && result.reason === "cycle") {
        deps.onLoopRefused(describeLoop(result.loop));
      }
    },
    addArrow(dependency) {
      editor.markHistoryStoppingPoint("planning: add arrow");
      createBoundArrow(dependency);
    },
    addAllMissingArrows() {
      editor.markHistoryStoppingPoint("planning: add missing arrows");
      editor.run(() => {
        for (const dependency of drift.get().ghostDependencies)
          createBoundArrow(dependency);
      });
    },
    setPriority(shapeIds, priority) {
      const lessonChanges = isLessonPriority(priority)
        ? shapeIds.flatMap((shapeId) => {
            const shape = editor.getShape(shapeId);
            const target = isLessonShape(shape)
              ? lesson(shape.props.lessonId)
              : undefined;
            const before = target?.priority ?? DEFAULT_PRIORITY;
            if (!target || before === priority || !isLessonPriority(before))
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
    deleteAllInvalidArrows() {
      const ids = drift.get().invalidArrows.map((a) => a.arrowId);
      if (ids.length === 0) return;
      editor.markHistoryStoppingPoint("planning: delete invalid arrows");
      editor.deleteShapes(ids);
    },
    createGoal() {
      const added = store.addGoal({ title: "New learning goal" });
      sync.adoptNewGoal(added.goal.id);
      editor.markHistoryStoppingPoint("planning: new goal");
      const id = createBox(added.goal, viewportSpot());
      editor.select(id);
      editor.setEditingShape(id);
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
            for (const dependency of drift.get().ghostDependencies) {
              createBoundArrow(dependency);
            }
          },
          { history: "ignore" }
        )
      );
      editor.zoomToFit();
    },
    tidyLayout() {
      const { positions } = layeredPositions();
      const updates = goalBoxes(editor).flatMap((box) => {
        const at = positions.get(box.props.goalId);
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
      deps.onDeleteRequested(deletionRequest(shapeIds, "delete"));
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
      stopReplayingLessonChanges();
      membership.dispose();
      lessonBoxUpkeep.dispose();
      stopLayering();
      sync.dispose();
      unsubscribe();
    },
  };
}
