import {
  entityKey,
  liveByKey,
  liveRelations,
  parentKeyOf,
  RELATION_ENDS,
  relationKey,
  type TreeEntity,
  type TreeEntityKind,
  type TreeRelation,
  type TreeRelationKind,
  type TreeSnapshot,
} from "./tree-diff.js";

export const CONFLICT_RULES = [
  "field",
  "text",
  "move",
  "neighbour",
  "gap",
  "archive",
  "parent",
  "end",
  "cycle",
] as const;

export type ConflictRule = (typeof CONFLICT_RULES)[number];

export interface MergeConflict {
  readonly rule: ConflictRule;
  readonly kind: TreeEntityKind | TreeRelationKind;
  readonly lineageId: string;
  readonly label: string;
  readonly field: string;
  readonly base: string | null;
  readonly ours: string | null;
  readonly theirs: string | null;
}

export const positionOf = (entity: TreeEntity) =>
  JSON.stringify([entity.parent, entity.order]);

export const conflictKey = (
  c: Pick<MergeConflict, "kind" | "lineageId" | "field">
) => `${c.kind}:${c.lineageId}:${c.field}`;

const LOOP_ARROW = " -> ";

export const loopLabel = (lineages: ReadonlyArray<string>) =>
  lineages.join(LOOP_ARROW);

export const loopEdges = (label: string) => {
  const path = label.split(LOOP_ARROW);
  return path.slice(1).map((to, i) => ({ from: path[i] ?? "", to }));
};

const isPosition = (c: MergeConflict) =>
  c.rule === "move" ||
  c.rule === "gap" ||
  (c.rule === "neighbour" && c.field === "position");

const isPresence = (c: MergeConflict) =>
  c.rule === "archive" || (c.rule === "neighbour" && c.field === "archived");

interface Working {
  readonly entities: Map<string, TreeEntity>;
  readonly relations: Map<string, TreeRelation>;
}

const working = (tree: TreeSnapshot): Working => ({
  entities: new Map(
    [...liveByKey(tree)].map(([key, e]) => [key, { ...e, live: true }])
  ),
  relations: new Map(tree.relations.map((r) => [relationKey(r), r])),
});

const snapshotOf = (w: Working): TreeSnapshot => ({
  entities: [...w.entities.values()],
  relations: [...w.relations.values()],
});

const keyOf = (e: TreeEntity) => entityKey(e.kind, e.lineageId);

const descendantsOf = (
  entities: ReadonlyMap<string, TreeEntity>,
  key: string
): string[] => {
  const children = new Map<string, string[]>();
  for (const [k, e] of entities) {
    const parent = parentKeyOf(e);
    if (parent !== null)
      children.set(parent, [...(children.get(parent) ?? []), k]);
  }
  const found: string[] = [];
  const stack = [...(children.get(key) ?? [])];
  while (stack.length > 0) {
    const next = stack.pop();
    if (next === undefined || found.includes(next)) continue;
    found.push(next);
    stack.push(...(children.get(next) ?? []));
  }
  return found;
};

const removeSubtree = (w: Working, key: string) => {
  for (const k of [key, ...descendantsOf(w.entities, key)]) {
    w.entities.delete(k);
  }
};

const endsPresent = (w: Working, r: TreeRelation) => {
  const [fromKind, toKind] = RELATION_ENDS[r.kind];
  return (
    w.entities.has(entityKey(fromKind, r.from)) &&
    w.entities.has(entityKey(toKind, r.to))
  );
};

const restore = (
  w: Working,
  side: TreeSnapshot,
  keys: readonly string[],
  withRows = true
) => {
  const live = liveByKey(side);
  const added: string[] = [];
  const add = (key: string) => {
    const entity = live.get(key);
    if (entity === undefined || w.entities.has(key)) return;
    w.entities.set(key, { ...entity, live: true });
    added.push(key);
  };
  for (const key of keys) {
    add(key);
    if (withRows) for (const child of descendantsOf(live, key)) add(child);
    let at = live.get(key);
    while (at !== undefined) {
      const parent = parentKeyOf(at);
      if (parent === null) break;
      add(parent);
      at = live.get(parent);
    }
  }
  const touched = new Set(added);
  for (const [key, r] of liveRelations(side.relations, live)) {
    const [fromKind, toKind] = RELATION_ENDS[r.kind];
    const touches =
      touched.has(entityKey(fromKind, r.from)) ||
      touched.has(entityKey(toKind, r.to));
    if (touches && endsPresent(w, r)) w.relations.set(key, r);
  }
};

const conflictEntityKey = (c: MergeConflict) => entityKey(c.kind, c.lineageId);

const isRelationKind = (kind: string): kind is TreeRelationKind =>
  kind in RELATION_ENDS;

const relationOf = (c: MergeConflict): TreeRelation | null => {
  const [edge] = loopEdges(c.lineageId);
  return edge === undefined || !isRelationKind(c.kind)
    ? null
    : { kind: c.kind, ...edge };
};

const parentKeyFor = (
  c: MergeConflict,
  w: Working,
  trees: ReadonlyArray<TreeSnapshot>
) => {
  const key = conflictEntityKey(c);
  const held =
    w.entities.get(key) ??
    trees.flatMap((t) => t.entities.filter((e) => keyOf(e) === key))[0];
  return held === undefined ? null : parentKeyOf(held);
};

const sideRelations = (side: TreeSnapshot) =>
  liveRelations(side.relations, liveByKey(side));

const takeLoop = (w: Working, c: MergeConflict, side: TreeSnapshot) => {
  const kind = c.kind;
  if (!isRelationKind(kind)) return;
  const has = sideRelations(side);
  for (const edge of loopEdges(c.lineageId)) {
    const r: TreeRelation = { kind, ...edge };
    const k = relationKey(r);
    if (has.has(k)) w.relations.set(k, r);
    else w.relations.delete(k);
  }
};

const takeEnd = (w: Working, c: MergeConflict, side: TreeSnapshot) => {
  const r = relationOf(c);
  if (r === null) return;
  const k = relationKey(r);
  if (!sideRelations(side).has(k)) {
    w.relations.delete(k);
    return;
  }
  const [fromKind, toKind] = RELATION_ENDS[r.kind];
  restore(w, side, [entityKey(fromKind, r.from), entityKey(toKind, r.to)]);
  w.relations.set(k, r);
};

const takeParent = (
  w: Working,
  c: MergeConflict,
  side: TreeSnapshot,
  others: ReadonlyArray<TreeSnapshot>
) => {
  const key = conflictEntityKey(c);
  const parent = parentKeyFor(c, w, [side, ...others]);
  if (parent !== null && liveByKey(side).has(parent)) {
    restore(w, side, [parent, key]);
  } else removeSubtree(w, key);
};

const takeEntity = (w: Working, c: MergeConflict, side: TreeSnapshot) => {
  const key = conflictEntityKey(c);
  const held = liveByKey(side).get(key);
  if (held === undefined) {
    if (isPosition(c) || isPresence(c)) removeSubtree(w, key);
    return;
  }
  const now = w.entities.get(key);
  if (now === undefined) {
    restore(w, side, [key]);
    return;
  }
  if (isPosition(c)) {
    w.entities.set(key, { ...now, parent: held.parent, order: held.order });
    restore(w, side, [key], false);
    return;
  }
  if (isPresence(c)) return;
  const fields: Record<string, string> = { ...now.fields };
  const value = held.fields[c.field];
  if (value === undefined) delete fields[c.field];
  else fields[c.field] = value;
  w.entities.set(key, { ...now, fields });
};

const takeSideInto = (
  w: Working,
  c: MergeConflict,
  side: TreeSnapshot,
  others: ReadonlyArray<TreeSnapshot>
) => {
  if (c.rule === "cycle") takeLoop(w, c, side);
  else if (c.rule === "end") takeEnd(w, c, side);
  else if (c.rule === "parent") takeParent(w, c, side, others);
  else takeEntity(w, c, side);
};

export const takeSide = (
  tree: TreeSnapshot,
  conflict: MergeConflict,
  side: TreeSnapshot,
  others: ReadonlyArray<TreeSnapshot> = []
): TreeSnapshot => {
  const w = working(tree);
  takeSideInto(w, conflict, side, others);
  return snapshotOf(w);
};

export const takeSides = (
  tree: TreeSnapshot,
  conflicts: ReadonlyArray<MergeConflict>,
  side: TreeSnapshot,
  others: ReadonlyArray<TreeSnapshot> = []
): TreeSnapshot => {
  const w = working(tree);
  for (const c of conflicts) takeSideInto(w, c, side, others);
  return snapshotOf(w);
};

export type ValueChoice =
  | { readonly ok: true; readonly tree: TreeSnapshot }
  | { readonly ok: false; readonly reason: string };

const PARENT_OF: Readonly<Record<TreeEntityKind, TreeEntityKind | null>> = {
  section: null,
  lesson: "section",
  video: "lesson",
  learningGoal: null,
  clip: "video",
  chapter: "video",
  clipMockup: "video",
  thumbnail: "video",
};

const isEntityKind = (kind: string): kind is TreeEntityKind =>
  kind in PARENT_OF;

const isPositionValue = (
  value: unknown
): value is readonly [string | null, string | number] =>
  Array.isArray(value) &&
  value.length === 2 &&
  (value[0] === null || typeof value[0] === "string") &&
  (typeof value[1] === "string" || typeof value[1] === "number");

export const takeValue = (
  tree: TreeSnapshot,
  conflict: MergeConflict,
  value: unknown,
  theirs: TreeSnapshot
): ValueChoice => {
  const w = working(tree);
  const key = conflictEntityKey(conflict);
  if (!isEntityKind(conflict.kind)) {
    return { ok: false, reason: "a relation Conflict takes ours or theirs" };
  }
  if (conflict.rule === "field" || conflict.rule === "text") {
    const now = w.entities.get(key);
    if (now === undefined) {
      return { ok: false, reason: "the Draft no longer has that entity" };
    }
    w.entities.set(key, {
      ...now,
      fields: {
        ...now.fields,
        [conflict.field]: JSON.stringify(value ?? null),
      },
    });
    return { ok: true, tree: snapshotOf(w) };
  }
  if (!isPosition(conflict)) {
    return {
      ok: false,
      reason: `a "${conflict.rule}" Conflict takes ours or theirs`,
    };
  }
  if (!isPositionValue(value)) {
    return {
      ok: false,
      reason: "a position is [parent lineage or null, order]",
    };
  }
  const [parent, order] = value;
  const parentKind = PARENT_OF[conflict.kind];
  if (
    parentKind !== null &&
    (parent === null || !w.entities.has(entityKey(parentKind, parent)))
  ) {
    return { ok: false, reason: `no live ${parentKind} ${parent} to go in` };
  }
  if (!w.entities.has(key)) restore(w, theirs, [key]);
  const now = w.entities.get(key);
  if (now === undefined) {
    return { ok: false, reason: "neither side has that entity" };
  }
  w.entities.set(key, { ...now, parent, order });
  return { ok: true, tree: snapshotOf(w) };
};

const DEPENDENCY_KINDS: ReadonlyArray<TreeRelationKind> = [
  "learningGoalDependency",
  "lessonDependency",
];

const ringFrom = (from: string, walk: ReadonlyArray<string>) => {
  const ring = [from, ...walk.slice(0, -1)];
  const smallest = ring.indexOf([...ring].sort()[0] ?? "");
  const rotated = [...ring.slice(smallest), ...ring.slice(0, smallest)];
  return [...rotated, rotated[0] ?? ""];
};

const walkBack = (
  first: TreeRelation,
  next: ReadonlyMap<string, ReadonlyArray<TreeRelation>>,
  outside: (r: TreeRelation) => number,
  full: number
): string[] | null => {
  const stateOf = (mask: number, node: string) => `${mask}|${node}`;
  const firstMask = outside(first);
  const cameFrom = new Map<string, string | null>([
    [stateOf(firstMask, first.to), null],
  ]);
  const queue: Array<{ node: string; mask: number }> = [
    { node: first.to, mask: firstMask },
  ];
  for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
    const here = stateOf(at.mask, at.node);
    if (at.node === first.from && at.mask === full) {
      const walk: string[] = [];
      for (
        let s: string | null = here;
        s !== null;
        s = cameFrom.get(s) ?? null
      ) {
        walk.unshift(s.slice(s.indexOf("|") + 1));
      }
      return walk;
    }
    for (const r of next.get(at.node) ?? []) {
      const mask = at.mask | outside(r);
      const state = stateOf(mask, r.to);
      if (cameFrom.has(state)) continue;
      cameFrom.set(state, here);
      queue.push({ node: r.to, mask });
    }
  }
  return null;
};

export const findLoop = (
  tree: TreeSnapshot,
  settled: ReadonlyArray<ReadonlySet<string>> = []
): { kind: TreeRelationKind; loop: string[] } | null => {
  const live = liveByKey(tree);
  const relations = [...liveRelations(tree.relations, live).values()].sort(
    (a, b) => (relationKey(a) < relationKey(b) ? -1 : 1)
  );
  const full = (1 << settled.length) - 1;
  const outside = (r: TreeRelation) =>
    settled.reduce(
      (mask, held, i) => (held.has(relationKey(r)) ? mask : mask | (1 << i)),
      0
    );
  for (const kind of DEPENDENCY_KINDS) {
    const edges = relations.filter((r) => r.kind === kind);
    const next = new Map<string, TreeRelation[]>();
    for (const r of edges) next.set(r.from, [...(next.get(r.from) ?? []), r]);
    for (const first of edges) {
      const walk = walkBack(first, next, outside, full);
      if (walk !== null) return { kind, loop: ringFrom(first.from, walk) };
    }
  }
  return null;
};

const ORDER_UNIQUE: ReadonlySet<TreeEntityKind> = new Set([
  "section",
  "lesson",
]);

export const dependencyKeys = (tree: TreeSnapshot): ReadonlySet<string> =>
  new Set(
    [...liveRelations(tree.relations, liveByKey(tree)).values()]
      .filter((r) => DEPENDENCY_KINDS.includes(r.kind))
      .map(relationKey)
  );

export const unwritable = (
  tree: TreeSnapshot,
  before?: TreeSnapshot
): string | null => {
  const loop = findLoop(tree, before ? [dependencyKeys(before)] : []);
  if (loop !== null) {
    return `that closes a loop of ${loop.kind}: ${loopLabel(loop.loop)}`;
  }
  const slots = new Map<string, string>();
  for (const e of liveByKey(tree).values()) {
    if (!ORDER_UNIQUE.has(e.kind) || e.order === null) continue;
    const slot = JSON.stringify([e.kind, e.parent, e.order]);
    const held = slots.get(slot);
    if (held !== undefined) {
      return `${e.label} and ${held} would share order ${String(e.order)}: give a free one with --value`;
    }
    slots.set(slot, e.label);
  }
  return null;
};
