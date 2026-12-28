export const LEARNING_GOAL_SHAPE_TYPE = "cvm-learning-goal";
export const LESSON_SHAPE_TYPE = "cvm-lesson";

const BOX_TYPES: ReadonlySet<unknown> = new Set([
  LEARNING_GOAL_SHAPE_TYPE,
  LESSON_SHAPE_TYPE,
]);

export const UNSTORED_META_KEYS = [
  "trayDeletion",
  "lessonChanges",
  "sectionColours",
] as const;

type Fields = Record<string, unknown>;

const isRecord = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isBox = (record: unknown) =>
  isRecord(record) &&
  record["typeName"] === "shape" &&
  BOX_TYPES.has(record["type"]);

const arrowEnd = (record: unknown) => {
  if (!isRecord(record) || record["typeName"] !== "binding") return null;
  const { type, fromId, toId, props } = record;
  if (type !== "arrow" || typeof fromId !== "string") return null;
  if (typeof toId !== "string" || !isRecord(props)) return null;
  const { terminal } = props;
  if (terminal !== "start" && terminal !== "end") return null;
  return { fromId, toId, terminal };
};

const goalArrowsOf = (records: Fields): Set<string> => {
  const isGoalBox = (id: string) => {
    const record = records[id];
    return isRecord(record) && record["type"] === LEARNING_GOAL_SHAPE_TYPE;
  };
  const ends = new Map<string, Set<string>>();
  for (const record of Object.values(records)) {
    const end = arrowEnd(record);
    if (!end || !isGoalBox(end.toId)) continue;
    const seen = ends.get(end.fromId) ?? new Set<string>();
    seen.add(end.terminal);
    ends.set(end.fromId, seen);
  }
  return new Set(
    [...ends].flatMap(([arrowId, seen]) => (seen.size === 2 ? [arrowId] : []))
  );
};

const withoutSessionMeta = (record: unknown) => {
  if (!isRecord(record) || record["typeName"] !== "document") return record;
  const meta = record["meta"];
  if (!isRecord(meta) || !UNSTORED_META_KEYS.some((key) => key in meta))
    return record;
  const kept = Object.fromEntries(
    Object.entries(meta).filter(
      ([key]) => !UNSTORED_META_KEYS.some((dropped) => dropped === key)
    )
  );
  return { ...record, meta: kept };
};

export function notesAndDrawingsOf<Document>(document: Document): Document {
  if (!isRecord(document) || !isRecord(document["store"])) return document;
  const records = document["store"];
  const dropped = new Set(
    Object.entries(records).flatMap(([id, record]) =>
      isBox(record) ? [id] : []
    )
  );
  for (const arrowId of goalArrowsOf(records)) dropped.add(arrowId);

  const lift = (record: Fields): Fields => {
    let next = record;
    for (let hops = 0; hops < 16; hops++) {
      const parentId = next["parentId"];
      if (typeof parentId !== "string" || !dropped.has(parentId)) return next;
      const parent = records[parentId];
      if (!isRecord(parent)) return next;
      const offset = (key: "x" | "y") => {
        const own = next[key];
        const above = parent[key];
        return typeof own === "number" && typeof above === "number"
          ? own + above
          : own;
      };
      next = {
        ...next,
        parentId: parent["parentId"],
        x: offset("x"),
        y: offset("y"),
      };
    }
    return next;
  };

  let changed = dropped.size > 0;
  const kept = Object.entries(records).flatMap(([id, record]) => {
    if (dropped.has(id)) return [];
    const end = arrowEnd(record);
    if (end && dropped.has(end.fromId)) {
      changed = true;
      return [];
    }
    const next = withoutSessionMeta(
      isRecord(record) && record["typeName"] === "shape" ? lift(record) : record
    );
    if (next !== record) changed = true;
    return [[id, next] as const];
  });
  if (!changed) return document;
  return { ...document, store: Object.fromEntries(kept) };
}
