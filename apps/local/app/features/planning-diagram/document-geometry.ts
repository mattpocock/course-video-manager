import type {
  PlanningGeometry,
  Point,
} from "@/packages/planning-diagram/flags";
import { LEARNING_GOAL_SHAPE_TYPE } from "./learning-goal-shape-type";
import { LESSON_SHAPE_TYPE } from "./lesson-shape-type";

interface StoredShape {
  type: string;
  x: number;
  y: number;
  parentId: string;
  props: Record<string, unknown>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const asShape = (value: unknown): StoredShape | null => {
  if (!isRecord(value) || value["typeName"] !== "shape") return null;
  const { type, x, y, parentId, props } = value;
  if (typeof type !== "string" || typeof x !== "number") return null;
  if (typeof y !== "number" || typeof parentId !== "string") return null;
  if (!isRecord(props)) return null;
  return { type, x, y, parentId, props };
};

const size = (props: Record<string, unknown>) => {
  const { w, h } = props;
  return typeof w === "number" && typeof h === "number" ? { w, h } : null;
};

export function planningGeometryFromDocument(
  document: unknown
): PlanningGeometry {
  const geometry: {
    goals: PlanningGeometry["goals"][number][];
    lessons: PlanningGeometry["lessons"][number][];
  } = { goals: [], lessons: [] };
  if (!isRecord(document) || !isRecord(document["store"])) return geometry;
  const records = document["store"];

  const origin = (parentId: string, seen = new Set<string>()): Point => {
    const parent = asShape(records[parentId]);
    if (!parent || seen.has(parentId)) return { x: 0, y: 0 };
    seen.add(parentId);
    const above = origin(parent.parentId, seen);
    return { x: above.x + parent.x, y: above.y + parent.y };
  };

  for (const record of Object.values(records)) {
    const shape = asShape(record);
    if (!shape) continue;
    const box = size(shape.props);
    if (!box) continue;
    const at = origin(shape.parentId);
    const x = at.x + shape.x;
    const y = at.y + shape.y;
    const { goalId, lessonId } = shape.props;
    if (shape.type === LEARNING_GOAL_SHAPE_TYPE && typeof goalId === "string") {
      geometry.goals.push({
        goalId,
        center: { x: x + box.w / 2, y: y + box.h / 2 },
      });
    }
    if (shape.type === LESSON_SHAPE_TYPE && typeof lessonId === "string") {
      geometry.lessons.push({ lessonId, box: { x, y, ...box } });
    }
  }
  return geometry;
}
