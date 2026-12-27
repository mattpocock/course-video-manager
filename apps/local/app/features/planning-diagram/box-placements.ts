import {
  createShapeId,
  type Editor,
  type TLCreateShapePartial,
  type TLShapeId,
} from "tldraw";
import type { PlanningDocument } from "@/packages/planning-diagram/document-store";
import type {
  BoxKind,
  BoxSpot,
  PlacedBox,
  PlacementStore,
} from "@/packages/planning-diagram/placement-store";
import type { PlanningState } from "@/packages/planning-diagram/store";
import {
  LEARNING_GOAL_SHAPE_TYPE,
  isLearningGoalShape,
  type LearningGoalShape,
} from "./learning-goal-shape-type";
import {
  LESSON_SHAPE_TYPE,
  isLessonShape,
  type LessonShape,
} from "./lesson-shape-type";

export const lineageOf = (row: { id: string; lineageId?: string }) =>
  row.lineageId ?? row.id;

export const boxShapeId = (kind: BoxKind, lineageId: string): TLShapeId =>
  createShapeId(`${kind}-${lineageId}`);

export const goalBoxShapeId = (goal: { id: string; lineageId?: string }) =>
  boxShapeId("goal", lineageOf(goal));

export const lessonBoxShapeId = (lesson: { id: string; lineageId?: string }) =>
  boxShapeId("lesson", lineageOf(lesson));

type BoxShape = LearningGoalShape | LessonShape;

const isBox = (shape: Parameters<typeof isLessonShape>[0]): shape is BoxShape =>
  isLearningGoalShape(shape) || isLessonShape(shape);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const rowOfRecord = (record: unknown, state: PlanningState) => {
  if (!isRecord(record) || record["typeName"] !== "shape") return undefined;
  const props = record["props"];
  if (!isRecord(props)) return undefined;
  if (record["type"] === LEARNING_GOAL_SHAPE_TYPE) {
    const goal = state.goals.find((g) => g.id === props["goalId"]);
    return { kind: "goal" as const, row: goal };
  }
  if (record["type"] === LESSON_SHAPE_TYPE) {
    const lesson = state.lessons.find((l) => l.id === props["lessonId"]);
    return { kind: "lesson" as const, row: lesson };
  }
  return undefined;
};

export function rekeyBoxes(
  document: PlanningDocument,
  state: PlanningState
): PlanningDocument {
  const renamed = new Map<string, string>();
  const dropped = new Set<string>();
  const taken = new Set<string>();
  for (const [id, record] of Object.entries(document.store)) {
    const box = rowOfRecord(record, state);
    if (!box) continue;
    const next = box.row ? boxShapeId(box.kind, lineageOf(box.row)) : null;
    if (next === null || taken.has(next)) {
      dropped.add(id);
      continue;
    }
    taken.add(next);
    renamed.set(id, next);
  }
  if (renamed.size === 0 && dropped.size === 0) return document;
  const idOf = (id: unknown) =>
    typeof id === "string" ? (renamed.get(id) ?? id) : id;
  const leftBehind = (record: Record<string, unknown>) => {
    const parentId = record["parentId"];
    if (typeof parentId !== "string" || !dropped.has(parentId)) return record;
    const parent = document.store[parentId];
    if (!isRecord(parent)) return record;
    const offset = (key: "x" | "y") => {
      const own = record[key];
      const above = parent[key];
      return typeof own === "number" && typeof above === "number"
        ? own + above
        : own;
    };
    return {
      ...record,
      parentId: parent["parentId"],
      x: offset("x"),
      y: offset("y"),
    };
  };
  const store = Object.fromEntries(
    Object.entries(document.store).flatMap(([id, record]) => {
      if (dropped.has(id)) return [];
      if (!isRecord(record)) return [[id, record]];
      if (record["typeName"] === "binding") {
        const { fromId, toId } = record;
        if (
          (typeof fromId === "string" && dropped.has(fromId)) ||
          (typeof toId === "string" && dropped.has(toId))
        )
          return [];
        return [[id, { ...record, fromId: idOf(fromId), toId: idOf(toId) }]];
      }
      if (record["typeName"] !== "shape") return [[id, record]];
      const nextId = renamed.get(id) ?? id;
      const kept = leftBehind(record);
      return [
        [nextId, { ...kept, id: nextId, parentId: idOf(kept["parentId"]) }],
      ];
    })
  );
  return { ...document, store };
}

const spotOf = (shape: BoxShape): BoxSpot => ({
  x: shape.x,
  y: shape.y,
  w: shape.props.w,
  h: shape.props.h,
});

const sameSpot = (a: BoxSpot, b: BoxSpot) =>
  a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

const lessonBoxOrigins = (editor: Editor) => {
  const origins = new Map<string, { x: number; y: number }>();
  for (const box of editor.getCurrentPageShapes().filter(isLessonShape)) {
    if (!origins.has(box.props.lessonId))
      origins.set(box.props.lessonId, { x: box.x, y: box.y });
  }
  return origins;
};

const goalOrigin = (
  origins: ReadonlyMap<string, { x: number; y: number }>,
  state: PlanningState,
  goalId: string
) => {
  const lessonId = state.goals.find((g) => g.id === goalId)?.lessonId;
  return (lessonId != null && origins.get(lessonId)) || { x: 0, y: 0 };
};

export function savedSpotOf(
  editor: Editor,
  state: PlanningState,
  shape: BoxShape
): BoxSpot {
  const spot = spotOf(shape);
  if (!isLearningGoalShape(shape)) return spot;
  const origin = goalOrigin(
    lessonBoxOrigins(editor),
    state,
    shape.props.goalId
  );
  return { ...spot, x: spot.x - origin.x, y: spot.y - origin.y };
}

export const GOAL_BOXES_ON_PAGE = "goalBoxesOnPage";

export interface FlattenedDocument {
  document: PlanningDocument;
  placedOnPage: ReadonlySet<string>;
}

export function flattenGoalBoxes(
  document: PlanningDocument
): FlattenedDocument {
  const records = document.store;
  const documentRecord = records["document:document"];
  const meta = isRecord(documentRecord) ? documentRecord["meta"] : undefined;
  const flat = isRecord(meta) && meta[GOAL_BOXES_ON_PAGE] === true;
  const placedOnPage = new Set<string>();
  interface PageOrigin {
    x: number;
    y: number;
    pageId: unknown;
  }
  const pageOrigin = (parentId: unknown, seen: Set<unknown>): PageOrigin => {
    const parent = typeof parentId === "string" ? records[parentId] : undefined;
    if (
      !isRecord(parent) ||
      parent["typeName"] !== "shape" ||
      seen.has(parentId)
    )
      return { x: 0, y: 0, pageId: parentId };
    seen.add(parentId);
    const above = pageOrigin(parent["parentId"], seen);
    const own = (key: "x" | "y") =>
      typeof parent[key] === "number" ? parent[key] : 0;
    return {
      x: above.x + own("x"),
      y: above.y + own("y"),
      pageId: above.pageId,
    };
  };
  const store = Object.fromEntries(
    Object.entries(records).map(([id, record]) => {
      if (
        !isRecord(record) ||
        record["typeName"] !== "shape" ||
        record["type"] !== LEARNING_GOAL_SHAPE_TYPE
      )
        return [id, record];
      const props = record["props"];
      const parentId = record["parentId"];
      const parent =
        typeof parentId === "string" ? records[parentId] : undefined;
      if (!isRecord(parent) || parent["typeName"] !== "shape") {
        if (!flat && isRecord(props) && typeof props["goalId"] === "string")
          placedOnPage.add(props["goalId"]);
        return [id, record];
      }
      const origin = pageOrigin(parentId, new Set());
      const at = (key: "x" | "y") => {
        const own = record[key];
        return typeof own === "number" ? own + origin[key] : own;
      };
      return [
        id,
        { ...record, parentId: origin.pageId, x: at("x"), y: at("y") },
      ];
    })
  );
  return { document: { ...document, store }, placedOnPage };
}

export function markGoalBoxesOnPage(editor: Editor) {
  const { meta } = editor.getDocumentSettings();
  if (meta[GOAL_BOXES_ON_PAGE] === true) return;
  editor.updateDocumentSettings({
    meta: { ...meta, [GOAL_BOXES_ON_PAGE]: true },
  });
}

const placedBoxOf = (
  shape: BoxShape,
  state: PlanningState
): PlacedBox | undefined => {
  if (isLearningGoalShape(shape)) {
    const goal = state.goals.find((g) => g.id === shape.props.goalId);
    return goal
      ? { kind: "goal", lineageId: lineageOf(goal), id: goal.id }
      : undefined;
  }
  const lesson = state.lessons.find((l) => l.id === shape.props.lessonId);
  return lesson
    ? { kind: "lesson", lineageId: lineageOf(lesson), id: lesson.id }
    : undefined;
};

export function placeBoxes(
  editor: Editor,
  state: PlanningState,
  placements: PlacementStore,
  options: { adoptUnplaced: boolean; placedOnPage?: ReadonlySet<string> }
) {
  const placedOnPage = options.placedOnPage ?? new Set<string>();
  const boxes = editor.getCurrentPageShapes().filter(isBox);
  const drawn = new Set(boxes.map((box) => box.id));
  const updateOf = (shape: BoxShape, spot: BoxSpot) =>
    sameSpot(spot, spotOf(shape))
      ? []
      : [
          {
            id: shape.id,
            type: shape.type,
            x: spot.x,
            y: spot.y,
            props: { w: spot.w, h: spot.h },
          },
        ];
  const lessonUpdates = boxes.filter(isLessonShape).flatMap((shape) => {
    const box = placedBoxOf(shape, state);
    if (!box) return [];
    const spot = placements.spot(box.kind, box.lineageId);
    if (!spot) {
      if (options.adoptUnplaced) placements.place(box, spotOf(shape));
      return [];
    }
    return updateOf(shape, spot);
  });
  const lessons = state.lessons.flatMap(
    (lesson): TLCreateShapePartial<LessonShape>[] => {
      const id = lessonBoxShapeId(lesson);
      const spot = placements.spot("lesson", lineageOf(lesson));
      if (!spot || drawn.has(id)) return [];
      if (boxes.some((b) => isLessonShape(b) && b.props.lessonId === lesson.id))
        return [];
      return [
        {
          id,
          type: LESSON_SHAPE_TYPE,
          x: spot.x,
          y: spot.y,
          props: {
            lessonId: lesson.id,
            seenTitle: lesson.title,
            sectionId: lesson.sectionId,
            w: spot.w,
            h: spot.h,
          },
        },
      ];
    }
  );
  const placeGoals = () => {
    const origins = lessonBoxOrigins(editor);
    const onCanvas = (goalId: string, spot: BoxSpot): BoxSpot => {
      if (placedOnPage.has(goalId)) return spot;
      const origin = goalOrigin(origins, state, goalId);
      return { ...spot, x: spot.x + origin.x, y: spot.y + origin.y };
    };
    const goalUpdates = boxes.filter(isLearningGoalShape).flatMap((shape) => {
      const box = placedBoxOf(shape, state);
      if (!box) return [];
      const spot = placements.spot(box.kind, box.lineageId);
      if (!spot) {
        if (options.adoptUnplaced)
          placements.place(box, savedSpotOf(editor, state, shape));
        return [];
      }
      return updateOf(shape, onCanvas(shape.props.goalId, spot));
    });
    const goals = state.goals.flatMap(
      (goal): TLCreateShapePartial<LearningGoalShape>[] => {
        const id = goalBoxShapeId(goal);
        const saved = placements.spot("goal", lineageOf(goal));
        if (!saved || drawn.has(id)) return [];
        if (
          boxes.some(
            (b) => isLearningGoalShape(b) && b.props.goalId === goal.id
          )
        )
          return [];
        const spot = onCanvas(goal.id, saved);
        return [
          {
            id,
            type: LEARNING_GOAL_SHAPE_TYPE,
            x: spot.x,
            y: spot.y,
            props: {
              goalId: goal.id,
              seenTitle: goal.title,
              sectionId: goal.sectionId ?? "",
              priority: goal.priority,
              w: spot.w,
              h: spot.h,
            },
          },
        ];
      }
    );
    if (goalUpdates.length > 0) editor.updateShapes(goalUpdates);
    if (goals.length > 0) editor.createShapes(goals);
  };
  editor.run(
    () => {
      if (lessonUpdates.length > 0) editor.updateShapes(lessonUpdates);
      if (lessons.length > 0) editor.createShapes(lessons);
      placeGoals();
    },
    { history: "ignore" }
  );
}

export interface PlacementSaving {
  quietly(run: () => void): void;
  resave(shapeIds: readonly TLShapeId[]): void;
  dispose(): void;
}

export function attachPlacementSaving(
  editor: Editor,
  deps: { state: () => PlanningState; placements: PlacementStore }
): PlacementSaving {
  let quiet = 0;
  const touched = new Map<TLShapeId, BoxShape>();
  const touch = (shape: BoxShape) => {
    if (quiet === 0) touched.set(shape.id, shape);
  };
  const touchGoalsOf = (lessonBox: BoxShape) => {
    if (quiet > 0 || !isLessonShape(lessonBox)) return;
    const { lessonId } = lessonBox.props;
    const held = new Set(
      deps
        .state()
        .goals.filter((g) => g.lessonId === lessonId)
        .map((g) => g.id)
    );
    for (const goal of editor
      .getCurrentPageShapes()
      .filter(isLearningGoalShape))
      if (held.has(goal.props.goalId)) touch(goal);
  };
  const settle = () => {
    if (touched.size === 0) return;
    const shapes = [...touched.values()];
    touched.clear();
    const state = deps.state();
    for (const last of shapes) {
      const box = placedBoxOf(last, state);
      if (!box) continue;
      const now = editor.getShape(last.id);
      if (now && isBox(now)) {
        deps.placements.place(box, savedSpotOf(editor, state, now));
        continue;
      }
      const stillDrawn = editor
        .getCurrentPageShapes()
        .filter(isBox)
        .some(
          (other) =>
            placedBoxOf(other, state)?.lineageId === box.lineageId &&
            other.type === last.type
        );
      if (!stillDrawn) deps.placements.remove(box);
    }
  };
  const cleanups = [
    editor.sideEffects.registerAfterCreateHandler("shape", (shape) => {
      if (!isBox(shape)) return;
      touch(shape);
      touchGoalsOf(shape);
    }),
    editor.sideEffects.registerAfterChangeHandler("shape", (prev, next) => {
      if (!isBox(prev) || !isBox(next)) return;
      if (sameSpot(spotOf(prev), spotOf(next))) return;
      touch(next);
      if (prev.x !== next.x || prev.y !== next.y) touchGoalsOf(next);
    }),
    editor.sideEffects.registerAfterDeleteHandler("shape", (shape) => {
      if (!isBox(shape)) return;
      touch(shape);
      touchGoalsOf(shape);
    }),
    editor.sideEffects.registerOperationCompleteHandler(settle),
  ];
  return {
    quietly(run) {
      quiet += 1;
      try {
        run();
      } finally {
        quiet -= 1;
      }
    },
    resave(shapeIds) {
      for (const id of shapeIds) {
        const shape = editor.getShape(id);
        if (shape && isBox(shape)) touched.set(id, shape);
      }
      settle();
    },
    dispose() {
      for (const cleanup of cleanups) cleanup();
    },
  };
}
