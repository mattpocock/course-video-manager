export const LEARNING_GOAL_SHAPE_TYPE = "cvm-learning-goal";

type Fields = Record<string, unknown>;

const isRecord = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type GoalBox = { readonly record: Fields; readonly props: Fields };

const goalBoxOf = (record: unknown): GoalBox | undefined => {
  if (!isRecord(record) || record["typeName"] !== "shape") return undefined;
  if (record["type"] !== LEARNING_GOAL_SHAPE_TYPE) return undefined;
  const props = record["props"];
  return isRecord(props) && typeof props["goalId"] === "string"
    ? { record, props }
    : undefined;
};

const goalIdOf = (box: GoalBox) => String(box.props["goalId"]);

const storeOf = (document: unknown) =>
  isRecord(document) && isRecord(document["store"])
    ? { document, store: document["store"] }
    : undefined;

export const goalBoxGoalIds = (document: unknown): string[] =>
  Object.values(storeOf(document)?.store ?? {}).flatMap((record) => {
    const box = goalBoxOf(record);
    return box === undefined ? [] : [goalIdOf(box)];
  });

export const repointGoalBoxes = (
  document: unknown,
  moves: ReadonlyMap<string, string>
): { document: unknown; moved: number } => {
  const held = storeOf(document);
  if (held === undefined) return { document, moved: 0 };
  let moved = 0;
  const store = Object.fromEntries(
    Object.entries(held.store).map(([key, record]) => {
      const box = goalBoxOf(record);
      const to = box && moves.get(goalIdOf(box));
      if (box === undefined || to === undefined || to === goalIdOf(box)) {
        return [key, record];
      }
      moved++;
      return [key, { ...box.record, props: { ...box.props, goalId: to } }];
    })
  );
  return moved === 0
    ? { document, moved }
    : { document: { ...held.document, store }, moved };
};
