import {
  entityKey,
  liveByKey,
  liveRelations,
  parentKeyOf,
  RELATION_ENDS,
  relationKey,
  type TreeEntity,
  type TreeRelation,
  type TreeSnapshot,
} from "./tree-diff.js";
import {
  conflictKey,
  dependencyKeys,
  findLoop,
  loopEdges,
  loopLabel,
  positionOf,
  takeSides,
  type ConflictRule,
  type MergeConflict,
} from "./tree-merge-choice.js";

export type { ConflictRule, MergeConflict } from "./tree-merge-choice.js";

export interface MergeResult {
  readonly merged: TreeSnapshot;
  readonly conflicts: ReadonlyArray<MergeConflict>;
}

const lcsPairs = (
  a: ReadonlyArray<string>,
  b: ReadonlyArray<string>
): Map<number, number> => {
  const width = b.length + 1;
  const lengths = new Uint32Array((a.length + 1) * width);
  const at = (i: number, j: number) => lengths[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i * width + j] =
        a[i] === b[j]
          ? at(i + 1, j + 1) + 1
          : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const pairs = new Map<number, number>();
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      pairs.set(i, j);
      i++;
      j++;
    } else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return pairs;
};

const sameLines = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((line, i) => line === b[i]);

export const mergeLines = (
  base: string,
  ours: string,
  theirs: string
): string | null => {
  const b = base.split("\n");
  const o = ours.split("\n");
  const t = theirs.split("\n");
  const toOurs = lcsPairs(b, o);
  const toTheirs = lcsPairs(b, t);
  const out: string[] = [];
  let ib = 0;
  let io = 0;
  let it = 0;
  for (;;) {
    let next = ib;
    while (
      next < b.length &&
      (toOurs.get(next) === undefined || toTheirs.get(next) === undefined)
    ) {
      next++;
    }
    const oEnd = next < b.length ? (toOurs.get(next) ?? o.length) : o.length;
    const tEnd = next < b.length ? (toTheirs.get(next) ?? t.length) : t.length;
    const baseHunk = b.slice(ib, next);
    const oursHunk = o.slice(io, oEnd);
    const theirsHunk = t.slice(it, tEnd);
    if (sameLines(oursHunk, baseHunk)) out.push(...theirsHunk);
    else if (sameLines(theirsHunk, baseHunk)) out.push(...oursHunk);
    else if (sameLines(oursHunk, theirsHunk)) out.push(...oursHunk);
    else return null;
    if (next >= b.length) return out.join("\n");
    const line = b[next];
    if (line !== undefined) out.push(line);
    ib = next + 1;
    io = oEnd + 1;
    it = tEnd + 1;
  }
};

const textOf = (canonical: string | undefined): string | null | undefined => {
  if (canonical === undefined) return undefined;
  const value: unknown = JSON.parse(canonical);
  if (value === null) return null;
  return typeof value === "string" ? value : undefined;
};

const mergeTextField = (
  base: string | undefined,
  ours: string,
  theirs: string
): string | null => {
  const o = textOf(ours);
  const t = textOf(theirs);
  const b = textOf(base);
  if (typeof o !== "string" || typeof t !== "string" || b === undefined) {
    return null;
  }
  const merged = mergeLines(b ?? "", o, t);
  return merged === null ? null : JSON.stringify(merged);
};

type Pick3 =
  | { readonly clean: true; readonly value: string | undefined }
  | { readonly clean: false };

const pick3 = (
  base: string | undefined,
  ours: string | undefined,
  theirs: string | undefined
): Pick3 => {
  if (ours === theirs) return { clean: true, value: ours };
  if (ours === base) return { clean: true, value: theirs };
  if (theirs === base) return { clean: true, value: ours };
  return { clean: false };
};

interface Sides {
  readonly base: TreeEntity | undefined;
  readonly ours: TreeEntity;
  readonly theirs: TreeEntity;
}

type Values = Readonly<Record<"base" | "ours" | "theirs", string | null>>;

const conflictOn = (
  entity: TreeEntity,
  rule: ConflictRule,
  field: string,
  values: Values
): MergeConflict => ({
  rule,
  kind: entity.kind,
  lineageId: entity.lineageId,
  label: entity.label,
  field,
  ...values,
});

const word = (value: string | null) =>
  value === null ? null : JSON.stringify(value);

const mergeField = (
  ours: TreeEntity,
  name: string,
  values: Readonly<Record<"b" | "o" | "t", string | undefined>>
): { value: string | undefined; conflict: MergeConflict | null } => {
  const { b, o, t } = values;
  const picked = pick3(b, o, t);
  if (picked.clean) return { value: picked.value, conflict: null };
  const lines = [textOf(b), textOf(o), textOf(t)];
  const hunks =
    typeof lines[1] === "string" &&
    typeof lines[2] === "string" &&
    lines.some((line) => typeof line === "string" && line.includes("\n"));
  const text =
    o === undefined || t === undefined ? null : mergeTextField(b, o, t);
  if (text !== null) return { value: text, conflict: null };
  return {
    value: o,
    conflict: conflictOn(ours, hunks ? "text" : "field", name, {
      base: b ?? null,
      ours: o ?? null,
      theirs: t ?? null,
    }),
  };
};

const mergeFields = (sides: Sides) => {
  const { base, ours, theirs } = sides;
  const conflicts: MergeConflict[] = [];
  const fields: Record<string, string> = {};
  const names = new Set([
    ...Object.keys(base?.fields ?? {}),
    ...Object.keys(ours.fields),
    ...Object.keys(theirs.fields),
  ]);
  for (const name of [...names].sort()) {
    const result = mergeField(ours, name, {
      b: base?.fields[name],
      o: ours.fields[name],
      t: theirs.fields[name],
    });
    if (result.value !== undefined) fields[name] = result.value;
    if (result.conflict !== null) conflicts.push(result.conflict);
  }
  return { fields, conflicts };
};

const mergePosition = (sides: Sides) => {
  const { base, ours, theirs } = sides;
  const before = base === undefined ? undefined : positionOf(base);
  const position = pick3(before, positionOf(ours), positionOf(theirs));
  const placedBy =
    position.clean && position.value === positionOf(theirs) ? theirs : ours;
  const conflict = position.clean
    ? null
    : conflictOn(ours, "move", "position", {
        base: before ?? null,
        ours: positionOf(ours),
        theirs: positionOf(theirs),
      });
  return { placedBy, conflict };
};

const mergeEntity = (
  sides: Sides
): { entity: TreeEntity; conflicts: MergeConflict[] } => {
  const { ours, theirs } = sides;
  const { fields, conflicts } = mergeFields(sides);
  const { placedBy, conflict } = mergePosition(sides);
  if (conflict !== null) conflicts.push(conflict);
  const sameFields = (side: TreeEntity) =>
    Object.keys(fields).length === Object.keys(side.fields).length &&
    Object.entries(fields).every(
      ([name, value]) => side.fields[name] === value
    );
  const labelled = sameFields(ours) || !sameFields(theirs) ? ours : theirs;
  return {
    entity: {
      kind: ours.kind,
      lineageId: ours.lineageId,
      id: ours.id,
      label: labelled.label,
      parent: placedBy.parent,
      order: placedBy.order,
      live: true,
      fields,
    },
    conflicts,
  };
};

const unchanged = (base: TreeEntity, side: TreeEntity) =>
  positionOf(base) === positionOf(side) &&
  JSON.stringify(Object.entries(base.fields).sort()) ===
    JSON.stringify(Object.entries(side.fields).sort());

const presence = (entity: TreeEntity | undefined, base: TreeEntity) =>
  entity === undefined
    ? "archived"
    : unchanged(base, entity)
      ? "unchanged"
      : "changed";

type Live = Readonly<Record<"b" | "o" | "t", ReadonlyMap<string, TreeEntity>>>;

const sideValues = (live: Live, key: string, of: (e: TreeEntity) => string) => {
  const at = (side: ReadonlyMap<string, TreeEntity>) => {
    const e = side.get(key);
    return e === undefined ? null : of(e);
  };
  return { base: at(live.b), ours: at(live.o), theirs: at(live.t) };
};

const orderTies = (
  live: Live,
  merged: ReadonlyMap<string, TreeEntity>,
  placedBy: ReadonlyMap<string, "ours" | "theirs">
) => {
  const slots = new Map<string, Array<readonly [string, TreeEntity]>>();
  for (const [key, entity] of merged) {
    if (entity.order === null) continue;
    const slot = JSON.stringify([entity.kind, entity.parent, entity.order]);
    slots.set(slot, [...(slots.get(slot) ?? []), [key, entity]]);
  }
  return [...slots.values()].flatMap((held) => {
    const sides = new Set(held.map(([key]) => placedBy.get(key)));
    if (!sides.has("ours") || !sides.has("theirs")) return [];
    return held
      .filter(([key]) => placedBy.get(key) === "theirs")
      .map(([key, entity]) =>
        conflictOn(entity, "gap", "position", sideValues(live, key, positionOf))
      );
  });
};

const before = (a: string | number, b: string | number) =>
  typeof a === "number" && typeof b === "number"
    ? a < b
    : String(a) < String(b);

const baseNeighbours = (
  live: Live,
  entity: TreeEntity,
  order: string | number
) => {
  const siblings = [...live.b.values()].filter(
    (e) =>
      e.kind === entity.kind && e.parent === entity.parent && e.order !== null
  );
  const prev = siblings
    .filter((e) => e.order !== null && before(e.order, order))
    .sort((x, y) => (before(x.order ?? 0, y.order ?? 0) ? 1 : -1))[0];
  const next = siblings
    .filter((e) => e.order !== null && before(order, e.order))
    .sort((x, y) => (before(x.order ?? 0, y.order ?? 0) ? -1 : 1))[0];
  return { prev, next };
};

const neighbourConflict = (
  live: Live,
  other: ReadonlyMap<string, TreeEntity>,
  neighbour: TreeEntity
): MergeConflict | null => {
  const nKey = entityKey(neighbour.kind, neighbour.lineageId);
  const there = other.get(nKey);
  if (there === undefined) {
    return conflictOn(neighbour, "neighbour", "archived", {
      base: word("live"),
      ours: word(live.o.has(nKey) ? "live" : "archived"),
      theirs: word(live.t.has(nKey) ? "live" : "archived"),
    });
  }
  if (positionOf(there) === positionOf(neighbour)) return null;
  return conflictOn(
    neighbour,
    "neighbour",
    "position",
    sideValues(live, nKey, positionOf)
  );
};

const gapConflicts = (
  live: Live,
  merged: ReadonlyMap<string, TreeEntity>,
  gaps: ReadonlyMap<string, ReadonlyArray<readonly [string, "ours" | "theirs"]>>
) => {
  const conflicts: MergeConflict[] = [];
  for (const inserts of gaps.values()) {
    const sides = new Set(inserts.map(([, side]) => side));
    if (sides.size < 2) continue;
    for (const [key, side] of inserts) {
      const entity = merged.get(key);
      if (side !== "theirs" || entity === undefined) continue;
      conflicts.push(
        conflictOn(entity, "gap", "position", sideValues(live, key, positionOf))
      );
    }
  }
  return conflicts;
};

const insertConflicts = (
  live: Live,
  merged: ReadonlyMap<string, TreeEntity>
) => {
  const conflicts: MergeConflict[] = [];
  const gaps = new Map<string, Array<readonly [string, "ours" | "theirs"]>>();
  for (const [key, entity] of merged) {
    if (live.b.has(key) || entity.order === null) continue;
    const inOurs = live.o.has(key);
    if (inOurs === live.t.has(key)) continue;
    const { prev, next } = baseNeighbours(live, entity, entity.order);
    for (const neighbour of [prev, next]) {
      if (neighbour === undefined) continue;
      const found = neighbourConflict(
        live,
        inOurs ? live.t : live.o,
        neighbour
      );
      if (found !== null) conflicts.push(found);
    }
    const gap = JSON.stringify([
      entity.kind,
      entity.parent,
      prev?.lineageId ?? null,
      next?.lineageId ?? null,
    ]);
    gaps.set(gap, [
      ...(gaps.get(gap) ?? []),
      [key, inOurs ? "ours" : "theirs"],
    ]);
  }
  return [...conflicts, ...gapConflicts(live, merged, gaps)];
};

const movedBy = (sides: Sides): "ours" | "theirs" | null => {
  const at = sides.base === undefined ? undefined : positionOf(sides.base);
  const oursMoved = positionOf(sides.ours) !== at;
  const theirsMoved = positionOf(sides.theirs) !== at;
  if (oursMoved === theirsMoved) return null;
  return oursMoved ? "ours" : "theirs";
};

const mergeEntities = (live: Live) => {
  const { b, o, t } = live;
  const merged = new Map<string, TreeEntity>();
  const placedBy = new Map<string, "ours" | "theirs">();
  const conflicts: MergeConflict[] = [];
  const keys = [...new Set([...b.keys(), ...o.keys(), ...t.keys()])].sort();
  for (const key of keys) {
    const was = b.get(key);
    const mine = o.get(key);
    const other = t.get(key);
    if (mine !== undefined && other !== undefined) {
      const sides = { base: was, ours: mine, theirs: other };
      const result = mergeEntity(sides);
      merged.set(key, result.entity);
      conflicts.push(...result.conflicts);
      const mover = movedBy(sides);
      if (mover !== null) placedBy.set(key, mover);
      continue;
    }
    const only = mine ?? other;
    if (only === undefined) continue;
    if (was === undefined) {
      merged.set(key, { ...only, live: true });
      placedBy.set(key, mine === undefined ? "theirs" : "ours");
      continue;
    }
    if (unchanged(was, only)) continue;
    conflicts.push(
      conflictOn(only, "archive", "archived", {
        base: word("live"),
        ours: word(presence(mine, was)),
        theirs: word(presence(other, was)),
      })
    );
  }
  conflicts.push(...insertConflicts(live, merged));
  conflicts.push(...orderTies(live, merged, placedBy));
  return { merged, conflicts };
};

const mergeRelations = (
  trees: Readonly<Record<"base" | "ours" | "theirs", TreeSnapshot>>,
  live: Live
) => {
  const b = liveRelations(trees.base.relations, live.b);
  const o = liveRelations(trees.ours.relations, live.o);
  const t = liveRelations(trees.theirs.relations, live.t);
  const relations: TreeRelation[] = [];
  const keys = [...new Set([...b.keys(), ...o.keys(), ...t.keys()])].sort();
  for (const key of keys) {
    const relation = o.get(key) ?? t.get(key) ?? b.get(key);
    if (relation === undefined) continue;
    const kept = b.has(key) ? o.has(key) && t.has(key) : true;
    if (kept) relations.push(relation);
  }
  return { relations, has: { b, o, t } };
};

type Has = Readonly<Record<"b" | "o" | "t", ReadonlyMap<string, TreeRelation>>>;

const present = (has: ReadonlyMap<string, TreeRelation>, key: string) =>
  has.has(key) ? word("present") : null;

const orphans = (
  known: ReadonlySet<string>,
  live: Live,
  tree: TreeSnapshot,
  start: TreeSnapshot,
  reported: ReadonlySet<string>
) => {
  const at = new Map(
    tree.entities.map((e) => [entityKey(e.kind, e.lineageId), e])
  );
  const leftTheTree = new Set(
    start.entities
      .map((e) => entityKey(e.kind, e.lineageId))
      .filter((key) => !at.has(key))
  );
  const wentWithItsParent = start.entities.filter((e) => {
    const key = entityKey(e.kind, e.lineageId);
    const parentKey = parentKeyOf(e);
    return (
      leftTheTree.has(key) &&
      !reported.has(key) &&
      (parentKey === null || !leftTheTree.has(parentKey))
    );
  });
  return [...tree.entities, ...wentWithItsParent].flatMap((entity) => {
    const parentKey = parentKeyOf(entity);
    if (parentKey === null || !known.has(parentKey) || at.has(parentKey)) {
      return [];
    }
    return [
      conflictOn(entity, "parent", "parent", {
        base: live.b.has(parentKey) ? word("live") : null,
        ours: word(live.o.has(parentKey) ? "live" : "archived"),
        theirs: word(live.t.has(parentKey) ? "live" : "archived"),
      }),
    ];
  });
};

const brokenEnds = (has: Has, tree: TreeSnapshot) => {
  const at = new Set(tree.entities.map((e) => entityKey(e.kind, e.lineageId)));
  return tree.relations.flatMap((r): MergeConflict[] => {
    const [fromKind, toKind] = RELATION_ENDS[r.kind];
    if (
      at.has(entityKey(fromKind, r.from)) &&
      at.has(entityKey(toKind, r.to))
    ) {
      return [];
    }
    const key = relationKey(r);
    const label = loopLabel([r.from, r.to]);
    return [
      {
        rule: "end",
        kind: r.kind,
        lineageId: label,
        label,
        field: "end",
        base: present(has.b, key),
        ours: present(has.o, key),
        theirs: present(has.t, key),
      },
    ];
  });
};

const loopConflict = (
  has: Has,
  kind: TreeRelation["kind"],
  loop: string[]
): MergeConflict => {
  const label = loopLabel(loop);
  const held = (side: ReadonlyMap<string, TreeRelation>) =>
    JSON.stringify(
      loopEdges(label)
        .filter((e) => side.has(relationKey({ kind, ...e })))
        .map((e) => [e.from, e.to])
    );
  return {
    rule: "cycle",
    kind,
    lineageId: label,
    label,
    field: "dependencies",
    base: held(has.b),
    ours: held(has.o),
    theirs: held(has.t),
  };
};

const keepOurs = (
  start: TreeSnapshot,
  found: ReadonlyArray<MergeConflict>,
  trees: Readonly<Record<"base" | "ours" | "theirs", TreeSnapshot>>,
  live: Live,
  has: Has
) => {
  const known = new Set(
    [trees.base, trees.ours, trees.theirs].flatMap((tree) =>
      tree.entities.map((e) => entityKey(e.kind, e.lineageId))
    )
  );
  const seen = new Set<string>();
  const conflicts: MergeConflict[] = [];
  let tree = start;
  let fresh = [...found];
  for (let round = 0; round < 50; round++) {
    const added = fresh.filter((c) => !seen.has(conflictKey(c)));
    for (const c of added) seen.add(conflictKey(c));
    conflicts.push(...added);
    tree = takeSides(tree, added, trees.ours, [trees.base, trees.theirs]);
    const loop = findLoop(tree, [
      dependencyKeys(trees.ours),
      dependencyKeys(trees.theirs),
    ]);
    const reported = new Set(
      conflicts.map((c) => entityKey(c.kind, c.lineageId))
    );
    fresh = [
      ...orphans(known, live, tree, start, reported),
      ...brokenEnds(has, tree),
      ...(loop === null ? [] : [loopConflict(has, loop.kind, loop.loop)]),
    ].filter((c) => !seen.has(conflictKey(c)));
    if (fresh.length === 0) break;
  }
  return { tree, conflicts };
};

export const mergeTrees = (
  base: TreeSnapshot,
  ours: TreeSnapshot,
  theirs: TreeSnapshot
): MergeResult => {
  const live: Live = {
    b: liveByKey(base),
    o: liveByKey(ours),
    t: liveByKey(theirs),
  };
  const entities = mergeEntities(live);
  const relations = mergeRelations({ base, ours, theirs }, live);
  const found = new Map<string, MergeConflict>();
  for (const c of entities.conflicts) {
    if (!found.has(conflictKey(c))) found.set(conflictKey(c), c);
  }
  const { tree, conflicts } = keepOurs(
    { entities: [...entities.merged.values()], relations: relations.relations },
    [...found.values()],
    { base, ours, theirs },
    live,
    relations.has
  );
  const merged = liveByKey(tree);
  return {
    merged: {
      entities: [...merged.values()],
      relations: [...liveRelations(tree.relations, merged).values()],
    },
    conflicts,
  };
};
