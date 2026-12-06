import {
  atom,
  computed,
  createShapeId,
  type Editor,
  type Signal,
  type TLShapeId,
} from "tldraw";
import {
  computeDrift,
  type DriftReport,
} from "@/packages/planning-diagram/drift";
import type {
  LearningGoalDependency,
  NewSection,
  PlanningGoal,
  PlanningState,
  PlanningStore,
} from "@/packages/planning-diagram/store";
import { goalBoxes, readCanvasFacts } from "./canvas-facts";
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
import { columnLayout, layeredLayout } from "./planning-layout";
import { writeTrayDeletion } from "./tray-deletions";
import { attachPlanningSync, isMidGesture } from "./planning-sync";
import {
  readSectionColours,
  sectionColourName,
  writeSectionColour,
  type SectionColourName,
} from "./section-colours";

const SPACING = {
  columnGap: 140,
  rowGap: 28,
  boxWidth: GOAL_BOX_WIDTH,
  boxHeight: GOAL_BOX_HEIGHT,
};

export type PlanningDeleteVia = "delete" | "erase" | "tray";

export interface PlanningDeleteRequest {
  shapeIds: TLShapeId[];
  goals: { goalId: string; title: string }[];
  via: PlanningDeleteVia;
}

export interface PlanningRuntime {
  readonly store: PlanningStore;
  readonly state: Signal<PlanningState>;
  readonly drift: Signal<DriftReport<TLShapeId>>;
  readonly sectionColours: Signal<Record<string, SectionColourName>>;
  readonly descriptions: DescriptionVisibility;
  readonly editingDescription: Signal<TLShapeId | null>;
  editDescription(shapeId: TLShapeId): void;
  stopEditingDescription(): void;
  setDescription(goalId: string, description: string): void;
  colourOf(sectionId: string): SectionColourName;
  setSectionColour(sectionId: string, colour: SectionColourName): void;
  goal(goalId: string): PlanningGoal | undefined;
  describeLoop(loop: readonly string[]): string;
  acknowledgeRename(shapeId: TLShapeId): void;
  acknowledgeAllRenames(): void;
  removeFromDiagram(shapeIds: readonly TLShapeId[]): void;
  restoreBox(shapeId: TLShapeId): void;
  restoreArrow(arrowId: TLShapeId): void;
  addArrow(dependency: LearningGoalDependency): void;
  addAllMissingArrows(): void;
  moveToSection(shapeIds: readonly TLShapeId[], sectionId: string): void;
  setPriority(shapeIds: readonly TLShapeId[], priority: number): void;
  unplace(shapeIds: readonly TLShapeId[]): void;
  placeGoal(goalId: string, at?: { x: number; y: number }): void;
  placeMissingGoals(): void;
  deleteAllInvalidArrows(): void;
  createGoal(sectionId: string): void;
  addSection(section: NewSection): void;
  moveSection(sectionId: string, direction: "up" | "down"): void;
  renameSection(sectionId: string, title: string): void;
  layOutEverything(): void;
  tidyLayout(): void;
  deletionRequest(
    shapeIds: readonly TLShapeId[],
    via: PlanningDeleteVia
  ): PlanningDeleteRequest;
  approveDeletion(request: PlanningDeleteRequest): void;
  requestDeletion(shapeIds: readonly TLShapeId[]): void;
  requestUnplacedDeletion(goalIds: readonly string[]): void;
  deleteUnplacedGoals(goalIds: readonly string[]): void;
  replay(run: () => void): void;
  dispose(): void;
}

const truncate = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

export function createPlanningRuntime(
  editor: Editor,
  deps: {
    store: PlanningStore;
    onLoopRefused: (description: string) => void;
    onDeleteRequested: (request: PlanningDeleteRequest) => void;
    descriptions?: DescriptionVisibility;
  }
): PlanningRuntime {
  const { store } = deps;
  const descriptions = deps.descriptions ?? createDescriptionVisibility();
  const editingDescription = atom<TLShapeId | null>(
    "planning-diagram: editing description",
    null
  );
  const state = atom("planning-diagram: store", store.getState());
  const unsubscribe = store.subscribe(() => state.set(store.getState()));
  const facts = computed("planning-diagram: canvas facts", () =>
    readCanvasFacts(editor)
  );
  let settled: DriftReport<TLShapeId> | null = null;
  const drift = computed("planning-diagram: drift", () => {
    if (settled && isMidGesture(editor)) return settled;
    settled = computeDrift(facts.get(), state.get());
    return settled;
  });
  const sectionColours = computed("planning-diagram: section colours", () =>
    readSectionColours(editor)
  );

  const goal = (goalId: string) =>
    state.get().goals.find((g) => g.id === goalId);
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
    editor.run(() => editor.updateShapes(updates), { history: "ignore" });
  };

  const layeredPositions = () => {
    const { goals, dependencies, sections } = state.get();
    const sectionOrder = sections.map((s) => s.id);
    const ordered = [...goals].sort(
      (a, b) =>
        sectionOrder.indexOf(a.sectionId) - sectionOrder.indexOf(b.sectionId)
    );
    return {
      ordered,
      positions: layeredLayout(ordered, dependencies, SPACING, placedHeight),
    };
  };

  const describeLoop = (loop: readonly string[]) =>
    loop
      .map((goalId) => truncate(goal(goalId)?.title ?? "(untitled)", 48))
      .join(" → ");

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
        sectionId: target.sectionId,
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
            props: { sectionId: live.sectionId, priority: live.priority },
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
          props: { seenTitle: live.title, sectionId: live.sectionId },
        }),
      { history: "ignore" }
    );
  };

  const sync = attachPlanningSync(editor, {
    store,
    onCycleRefused: (loop) => deps.onLoopRefused(describeLoop(loop)),
    onEraseGoals: (shapeIds) =>
      deps.onDeleteRequested(deletionRequest(shapeIds, "erase")),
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
    sectionColours,
    descriptions,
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
      sectionColourName(
        sectionColours.get(),
        state.get().sections.map((s) => s.id),
        sectionId
      ),
    setSectionColour: (sectionId, colour) =>
      writeSectionColour(editor, sectionId, colour),
    goal,
    describeLoop,
    acknowledgeRename,
    acknowledgeAllRenames() {
      for (const renamed of drift.get().renamedBoxes) {
        acknowledgeRename(renamed.shapeId);
      }
    },
    removeFromDiagram(shapeIds) {
      editor.markHistoryStoppingPoint("planning: remove from diagram");
      editor.deleteShapes([...shapeIds]);
    },
    restoreBox(shapeId) {
      const shape = editor.getShape(shapeId);
      if (!isLearningGoalShape(shape)) return;
      const restored = store.restoreGoal({
        id: shape.props.goalId,
        sectionId: shape.props.sectionId,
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
    moveToSection(shapeIds, sectionId) {
      const boxes = liveBoxes(shapeIds);
      if (boxes.length === 0) return;
      editor.markHistoryStoppingPoint("planning: move to section");
      editor.updateShapes(
        boxes.map((box) => ({
          id: box.id,
          type: LEARNING_GOAL_SHAPE_TYPE,
          props: { sectionId },
        }))
      );
    },
    setPriority(shapeIds, priority) {
      const boxes = liveBoxes(shapeIds);
      if (boxes.length === 0) return;
      editor.markHistoryStoppingPoint("planning: set priority");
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
      editor.run(() => {
        const ids = missing.map((target) =>
          createBox(target, positions.get(target.id) ?? viewportSpot())
        );
        drawArrowsOf(new Set(missing.map((target) => target.id)));
        editor.select(...ids);
      });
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
    createGoal(sectionId) {
      const added = store.addGoal({ sectionId, title: "New learning goal" });
      if (!added.ok) return;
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
      editor.updateShapes(updates);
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
    replay: (run) => sync.replay(run),
    dispose() {
      sync.dispose();
      unsubscribe();
    },
  };
}
