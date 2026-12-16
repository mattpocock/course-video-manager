import type { PlanningDocument } from "@/packages/planning-diagram/document-store";
import { LEARNING_GOAL_SHAPE_TYPE } from "./learning-goal-shape-type";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const arrowEnd = (value: unknown) => {
  if (!isRecord(value) || value["typeName"] !== "binding") return null;
  const { type, fromId, toId, props } = value;
  if (type !== "arrow" || typeof fromId !== "string") return null;
  if (typeof toId !== "string" || !isRecord(props)) return null;
  const { terminal } = props;
  if (terminal !== "start" && terminal !== "end") return null;
  return { fromId, toId, terminal };
};

export function withoutGoalArrows(
  document: PlanningDocument
): PlanningDocument {
  const records = document.store;
  const isGoalBox = (id: string) => {
    const record = records[id];
    return (
      isRecord(record) &&
      record["typeName"] === "shape" &&
      record["type"] === LEARNING_GOAL_SHAPE_TYPE
    );
  };
  const goalEnds = new Map<string, Set<string>>();
  for (const record of Object.values(records)) {
    const end = arrowEnd(record);
    if (!end || !isGoalBox(end.toId)) continue;
    const ends = goalEnds.get(end.fromId) ?? new Set<string>();
    ends.add(end.terminal);
    goalEnds.set(end.fromId, ends);
  }
  const goalArrows = new Set(
    [...goalEnds].flatMap(([arrowId, ends]) =>
      ends.size === 2 ? [arrowId] : []
    )
  );
  if (goalArrows.size === 0) return document;
  const kept = Object.entries(records).filter(([id, record]) => {
    if (goalArrows.has(id)) return false;
    const end = arrowEnd(record);
    return !end || !goalArrows.has(end.fromId);
  });
  return { ...document, store: Object.fromEntries(kept) };
}
