import {
  entityKey,
  liveByKey,
  liveRelations,
  parentKeyOf,
  RELATION_ENDS,
  type TreeEntity,
  type TreeEntityKind,
  type TreeRelation,
  type TreeRelationKind,
  type TreeSnapshot,
} from "./tree-diff.js";

export interface MergeConflict {
  readonly kind: TreeEntityKind | TreeRelationKind;
  readonly lineageId: string;
  readonly label: string;
  readonly field: string;
  readonly base: string | null;
  readonly ours: string | null;
  readonly theirs: string | null;
}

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

const positionOf = (entity: TreeEntity) =>
  JSON.stringify([entity.parent, entity.order]);

interface Sides {
  readonly base: TreeEntity | undefined;
  readonly ours: TreeEntity;
  readonly theirs: TreeEntity;
}

const conflictOn = (
  entity: TreeEntity,
  field: string,
  values: Readonly<Record<"base" | "ours" | "theirs", string | null>>
): MergeConflict => ({
  kind: entity.kind,
  lineageId: entity.lineageId,
  label: entity.label,
  field,
  ...values,
});

const mergeField = (
  ours: TreeEntity,
  name: string,
  values: Readonly<Record<"b" | "o" | "t", string | undefined>>
): { value: string | undefined; conflict: MergeConflict | null } => {
  const { b, o, t } = values;
  const picked = pick3(b, o, t);
  if (picked.clean) return { value: picked.value, conflict: null };
  const text =
    o === undefined || t === undefined ? null : mergeTextField(b, o, t);
  if (text !== null) return { value: text, conflict: null };
  return {
    value: undefined,
    conflict: conflictOn(ours, name, {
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
    : conflictOn(ours, "position", {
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

const orderTies = (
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
      .map(([, entity]) =>
        conflictOn(entity, "position", {
          base: null,
          ours: positionOf(entity),
          theirs: positionOf(entity),
        })
      );
  });
};

const movedBy = (sides: Sides): "ours" | "theirs" | null => {
  const at = sides.base === undefined ? undefined : positionOf(sides.base);
  const oursMoved = positionOf(sides.ours) !== at;
  const theirsMoved = positionOf(sides.theirs) !== at;
  if (oursMoved === theirsMoved) return null;
  return oursMoved ? "ours" : "theirs";
};

const missingParents = (
  trees: ReadonlyArray<TreeSnapshot>,
  live: Readonly<Record<"b" | "o" | "t", ReadonlyMap<string, TreeEntity>>>,
  merged: ReadonlyMap<string, TreeEntity>
) => {
  const known = new Set(
    trees.flatMap((tree) =>
      tree.entities.map((e) => entityKey(e.kind, e.lineageId))
    )
  );
  return [...merged.values()].flatMap((entity) => {
    const parentKey = parentKeyOf(entity);
    if (parentKey === null || !known.has(parentKey) || merged.has(parentKey)) {
      return [];
    }
    return [
      conflictOn(entity, "parent", {
        base: live.b.has(parentKey) ? "live" : null,
        ours: live.o.has(parentKey) ? "live" : "archived",
        theirs: live.t.has(parentKey) ? "live" : "archived",
      }),
    ];
  });
};

const mergeEntities = (
  base: TreeSnapshot,
  ours: TreeSnapshot,
  theirs: TreeSnapshot
) => {
  const b = liveByKey(base);
  const o = liveByKey(ours);
  const t = liveByKey(theirs);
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
      conflictOn(only, "archived", {
        base: "live",
        ours: presence(mine, was),
        theirs: presence(other, was),
      })
    );
  }
  conflicts.push(...missingParents([base, ours, theirs], { b, o, t }, merged));
  conflicts.push(...orderTies(merged, placedBy));
  return { b, o, t, merged, conflicts };
};

const relationLabel = (r: TreeRelation) => `${r.from} -> ${r.to}`;

const mergeRelations = (
  trees: Readonly<Record<"base" | "ours" | "theirs", TreeSnapshot>>,
  live: Readonly<Record<"b" | "o" | "t", ReadonlyMap<string, TreeEntity>>>,
  merged: ReadonlyMap<string, TreeEntity>
) => {
  const b = liveRelations(trees.base.relations, live.b);
  const o = liveRelations(trees.ours.relations, live.o);
  const t = liveRelations(trees.theirs.relations, live.t);
  const relations: TreeRelation[] = [];
  const conflicts: MergeConflict[] = [];
  const keys = [...new Set([...b.keys(), ...o.keys(), ...t.keys()])].sort();
  for (const key of keys) {
    const relation = o.get(key) ?? t.get(key) ?? b.get(key);
    if (relation === undefined) continue;
    const kept = b.has(key) ? o.has(key) && t.has(key) : true;
    if (!kept) continue;
    const [fromKind, toKind] = RELATION_ENDS[relation.kind];
    const endsLive =
      merged.has(entityKey(fromKind, relation.from)) &&
      merged.has(entityKey(toKind, relation.to));
    if (endsLive) {
      relations.push(relation);
      continue;
    }
    conflicts.push({
      kind: relation.kind,
      lineageId: relationLabel(relation),
      label: relationLabel(relation),
      field: "end",
      base: b.has(key) ? "present" : null,
      ours: o.has(key) ? "present" : null,
      theirs: t.has(key) ? "present" : null,
    });
  }
  return { relations, conflicts };
};

export const mergeTrees = (
  base: TreeSnapshot,
  ours: TreeSnapshot,
  theirs: TreeSnapshot
): MergeResult => {
  const entities = mergeEntities(base, ours, theirs);
  const relations = mergeRelations(
    { base, ours, theirs },
    entities,
    entities.merged
  );
  return {
    merged: {
      entities: [...entities.merged.values()],
      relations: relations.relations,
    },
    conflicts: [...entities.conflicts, ...relations.conflicts],
  };
};
