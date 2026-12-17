import {
  createShapeId,
  type Editor,
  type TLCreateShapePartial,
  type TLShapeId,
} from "tldraw";
import { scribblesOf } from "@cvm/core/lib/planning-scribbles";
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

const numberOr = (value: unknown, fallback: number) =>
  typeof value === "number" ? value : fallback;

export function legacyBoxPlacements(
  legacy: PlanningDocument,
  state: PlanningState
): {
  placements: { box: PlacedBox; spot: BoxSpot }[];
  scribbles: PlanningDocument;
} {
  const document = rekeyBoxes(legacy, state);
  const records = document.store;
  const lessonBoxIdOf = new Map(
    state.lessons.map((lesson) => [lesson.id, lessonBoxShapeId(lesson)])
  );
  const placements = Object.values(records).flatMap((record) => {
    const box = rowOfRecord(record, state);
    if (!box?.row || !isRecord(record)) return [];
    const props = isRecord(record["props"]) ? record["props"] : {};
    let x = numberOr(record["x"], 0);
    let y = numberOr(record["y"], 0);
    const parentId = record["parentId"];
    const onPage = typeof parentId === "string" && parentId.startsWith("page:");
    const lessonId =
      box.kind === "goal"
        ? state.goals.find((g) => g.id === box.row?.id)?.lessonId
        : null;
    const lessonBox = lessonId
      ? records[lessonBoxIdOf.get(lessonId) ?? ""]
      : undefined;
    if (onPage && isRecord(lessonBox)) {
      x -= numberOr(lessonBox["x"], 0);
      y -= numberOr(lessonBox["y"], 0);
    }
    return [
      {
        box: { kind: box.kind, lineageId: lineageOf(box.row), id: box.row.id },
        spot: {
          x,
          y,
          w: numberOr(props["w"], 0),
          h: numberOr(props["h"], 0),
        },
      },
    ];
  });
  return { placements, scribbles: scribblesOf(document) };
}

const spotOf = (shape: BoxShape): BoxSpot => ({
  x: shape.x,
  y: shape.y,
  w: shape.props.w,
  h: shape.props.h,
});

const sameSpot = (a: BoxSpot, b: BoxSpot) =>
  a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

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
  placements: PlacementStore
) {
  const boxes = editor.getCurrentPageShapes().filter(isBox);
  const drawn = new Set(boxes.map((box) => box.id));
  const updates = boxes.flatMap((shape) => {
    const box = placedBoxOf(shape, state);
    if (!box) return [];
    const spot = placements.spot(box.kind, box.lineageId);
    if (!spot) return [];
    if (sameSpot(spot, spotOf(shape))) return [];
    return [
      {
        id: shape.id,
        type: shape.type,
        x: spot.x,
        y: spot.y,
        props: { w: spot.w, h: spot.h },
      },
    ];
  });
  const lessonBoxOf = new Map<string, TLShapeId>();
  for (const box of boxes.filter(isLessonShape)) {
    if (!lessonBoxOf.has(box.props.lessonId))
      lessonBoxOf.set(box.props.lessonId, box.id);
  }
  const lessons = state.lessons.flatMap(
    (lesson): TLCreateShapePartial<LessonShape>[] => {
      const id = lessonBoxShapeId(lesson);
      const spot = placements.spot("lesson", lineageOf(lesson));
      if (!spot || drawn.has(id)) return [];
      if (boxes.some((b) => isLessonShape(b) && b.props.lessonId === lesson.id))
        return [];
      lessonBoxOf.set(lesson.id, id);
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
  const goals = state.goals.flatMap(
    (goal): TLCreateShapePartial<LearningGoalShape>[] => {
      const id = goalBoxShapeId(goal);
      const spot = placements.spot("goal", lineageOf(goal));
      if (!spot || drawn.has(id)) return [];
      if (
        boxes.some((b) => isLearningGoalShape(b) && b.props.goalId === goal.id)
      )
        return [];
      const parent =
        goal.lessonId === null ? undefined : lessonBoxOf.get(goal.lessonId);
      return [
        {
          id,
          type: LEARNING_GOAL_SHAPE_TYPE,
          ...(parent ? { parentId: parent } : {}),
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
  if (updates.length === 0 && lessons.length === 0 && goals.length === 0)
    return;
  editor.run(
    () => {
      editor.updateShapes(updates);
      editor.createShapes([...lessons, ...goals]);
    },
    { history: "ignore" }
  );
}

export interface PlacementSaving {
  quietly(run: () => void): void;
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
        deps.placements.place(box, spotOf(now));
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
      if (isBox(shape)) touch(shape);
    }),
    editor.sideEffects.registerAfterChangeHandler("shape", (prev, next) => {
      if (!isBox(prev) || !isBox(next)) return;
      if (sameSpot(spotOf(prev), spotOf(next))) return;
      touch(next);
    }),
    editor.sideEffects.registerAfterDeleteHandler("shape", (shape) => {
      if (isBox(shape)) touch(shape);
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
    dispose() {
      for (const cleanup of cleanups) cleanup();
    },
  };
}
