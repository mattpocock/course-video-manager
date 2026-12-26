import type { PlanningDocument } from "@/packages/planning-diagram/document-store";
import type { LearningGoalDependency } from "@/packages/planning-diagram/store";
import { LEARNING_GOAL_SHAPE_TYPE } from "./learning-goal-shape-type";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

interface ArrowEnd {
  fromId: string;
  toId: string;
  terminal: "start" | "end";
}

const arrowEnd = (value: unknown): ArrowEnd | null => {
  if (!isRecord(value) || value["typeName"] !== "binding") return null;
  const { type, fromId, toId, props } = value;
  if (type !== "arrow" || typeof fromId !== "string") return null;
  if (typeof toId !== "string" || !isRecord(props)) return null;
  const { terminal } = props;
  if (terminal !== "start" && terminal !== "end") return null;
  return { fromId, toId, terminal };
};

const dependencyKey = (prerequisiteId: string, dependentId: string) =>
  `${prerequisiteId}\u0000${dependentId}`;

export function withoutStaleGoalArrows(
  document: PlanningDocument,
  dependencies: readonly LearningGoalDependency[]
): PlanningDocument {
  const records = document.store;
  const goalIdOfBox = (id: string) => {
    const record = records[id];
    if (!isRecord(record) || record["typeName"] !== "shape") return null;
    if (record["type"] !== LEARNING_GOAL_SHAPE_TYPE) return null;
    const props = record["props"];
    if (!isRecord(props)) return null;
    const { goalId } = props;
    return typeof goalId === "string" ? goalId : null;
  };
  const goalEnds = new Map<string, { start?: string; end?: string }>();
  for (const record of Object.values(records)) {
    const end = arrowEnd(record);
    if (!end) continue;
    const goalId = goalIdOfBox(end.toId);
    if (goalId === null) continue;
    const ends = goalEnds.get(end.fromId) ?? {};
    ends[end.terminal] = goalId;
    goalEnds.set(end.fromId, ends);
  }
  const wanted = new Set(
    dependencies.map((d) => dependencyKey(d.prerequisiteId, d.dependentId))
  );
  const drawn = new Set<string>();
  const stale = new Set<string>();
  for (const id of Object.keys(records)) {
    const ends = goalEnds.get(id);
    if (ends?.start === undefined || ends.end === undefined) continue;
    const key = dependencyKey(ends.start, ends.end);
    if (wanted.has(key) && !drawn.has(key)) drawn.add(key);
    else stale.add(id);
  }
  if (stale.size === 0) return document;
  const kept = Object.entries(records).filter(([id, record]) => {
    if (stale.has(id)) return false;
    const end = arrowEnd(record);
    return !end || !stale.has(end.fromId);
  });
  return { ...document, store: Object.fromEntries(kept) };
}
