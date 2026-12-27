export const TREE_ENTITY_KINDS = [
  "section",
  "lesson",
  "video",
  "learningGoal",
  "clip",
  "chapter",
  "clipMockup",
  "thumbnail",
] as const;

export type TreeEntityKind = (typeof TREE_ENTITY_KINDS)[number];

export const TREE_RELATION_KINDS = [
  "learningGoalDependency",
  "lessonDependency",
  "chapterLearningGoal",
] as const;

export type TreeRelationKind = (typeof TREE_RELATION_KINDS)[number];

export interface TreeEntity {
  readonly kind: TreeEntityKind;
  readonly lineageId: string;
  readonly id: string;
  readonly label: string;
  readonly parent: string | null;
  readonly order: string | number | null;
  readonly live: boolean;
  readonly fields: Readonly<Record<string, string>>;
}

export interface TreeRelation {
  readonly kind: TreeRelationKind;
  readonly from: string;
  readonly to: string;
}

export interface TreeSnapshot {
  readonly entities: ReadonlyArray<TreeEntity>;
  readonly relations: ReadonlyArray<TreeRelation>;
}

export const EMPTY_TREE: TreeSnapshot = { entities: [], relations: [] };

interface EntityRef {
  readonly entity: TreeEntityKind;
  readonly lineageId: string;
  readonly id: string;
  readonly label: string;
}

export type TreeChange =
  | (EntityRef & { readonly change: "added" | "archived" })
  | (EntityRef & {
      readonly change: "moved";
      readonly how: "parent" | "order";
      readonly from: string | null;
      readonly to: string | null;
    })
  | (EntityRef & {
      readonly change: "changed";
      readonly fields: ReadonlyArray<string>;
    })
  | {
      readonly relation: TreeRelationKind;
      readonly change: "added" | "removed";
      readonly from: string;
      readonly to: string;
    };

export const entityKey = (kind: string, lineageId: string) =>
  `${kind}:${lineageId}`;

export const matchByLineage = <
  B extends { readonly lineageId: string },
  A extends { readonly lineageId: string },
>(
  before: Iterable<B>,
  after: Iterable<A>
) => {
  const beforeByLineage = new Map<string, B>();
  for (const row of before) beforeByLineage.set(row.lineageId, row);
  const afterByLineage = new Map<string, A>();
  for (const row of after) afterByLineage.set(row.lineageId, row);
  const matched: Array<readonly [B, A]> = [];
  const added: A[] = [];
  for (const [lineageId, row] of afterByLineage) {
    const old = beforeByLineage.get(lineageId);
    if (old === undefined) added.push(row);
    else matched.push([old, row]);
  }
  const removed = [...beforeByLineage.values()].filter(
    (row) => !afterByLineage.has(row.lineageId)
  );
  return { matched, added, removed, beforeByLineage, afterByLineage };
};

export const compareOrder = (a: TreeEntity, b: TreeEntity) => {
  const x = a.order ?? "";
  const y = b.order ?? "";
  if (x < y) return -1;
  if (x > y) return 1;
  return a.lineageId < b.lineageId ? -1 : a.lineageId > b.lineageId ? 1 : 0;
};

const longestCommonSubsequence = (
  a: ReadonlyArray<string>,
  b: ReadonlyArray<string>
): Set<string> => {
  const width = b.length + 1;
  const lengths = Array.from({ length: (a.length + 1) * width }, () => 0);
  const at = (i: number, j: number) => lengths[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i * width + j] =
        a[i] === b[j]
          ? at(i + 1, j + 1) + 1
          : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const kept = new Set<string>();
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const left = a[i];
    if (left !== undefined && left === b[j]) {
      kept.add(left);
      i++;
      j++;
    } else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return kept;
};

const refOf = (entity: TreeEntity): EntityRef => ({
  entity: entity.kind,
  lineageId: entity.lineageId,
  id: entity.id,
  label: entity.label,
});

const PARENT_KIND: Record<TreeEntityKind, TreeEntityKind | null> = {
  section: null,
  lesson: "section",
  video: "lesson",
  learningGoal: null,
  clip: "video",
  chapter: "video",
  clipMockup: "video",
  thumbnail: "video",
};

export const parentKeyOf = (entity: TreeEntity) => {
  const kind = PARENT_KIND[entity.kind];
  return kind === null || entity.parent === null
    ? null
    : entityKey(kind, entity.parent);
};

export const liveByKey = (tree: TreeSnapshot) => {
  const byKey = new Map<string, TreeEntity>();
  for (const entity of tree.entities) {
    byKey.set(entityKey(entity.kind, entity.lineageId), entity);
  }
  const memo = new Map<string, boolean>();
  const isLive = (key: string, entity: TreeEntity): boolean => {
    const known = memo.get(key);
    if (known !== undefined) return known;
    memo.set(key, false);
    const parentKey = parentKeyOf(entity);
    const parent = parentKey === null ? undefined : byKey.get(parentKey);
    const live =
      entity.live &&
      (parentKey === null || parent === undefined || isLive(parentKey, parent));
    memo.set(key, live);
    return live;
  };
  return new Map([...byKey].filter(([key, entity]) => isLive(key, entity)));
};

const withoutFolded = (
  changes: ReadonlyArray<TreeChange>,
  entityAt: (key: string) => TreeEntity | undefined
): TreeChange[] => {
  const whole = new Map<string, TreeChange["change"]>();
  for (const c of changes) {
    if ("entity" in c && (c.change === "added" || c.change === "archived")) {
      whole.set(entityKey(c.entity, c.lineageId), c.change);
    }
  }
  return changes.filter((c) => {
    if (!("entity" in c) || (c.change !== "added" && c.change !== "archived")) {
      return true;
    }
    const entity = entityAt(entityKey(c.entity, c.lineageId));
    const parentKey = entity === undefined ? null : parentKeyOf(entity);
    return parentKey === null || whole.get(parentKey) !== c.change;
  });
};

const reordered = (
  stayed: ReadonlyArray<readonly [TreeEntity, TreeEntity]>
): TreeEntity[] => {
  const groups = new Map<string, Array<readonly [TreeEntity, TreeEntity]>>();
  for (const pair of stayed) {
    const [, after] = pair;
    if (after.order === null) continue;
    const group = `${after.kind}:${after.parent ?? ""}`;
    groups.set(group, [...(groups.get(group) ?? []), pair]);
  }
  const moved: TreeEntity[] = [];
  for (const pairs of groups.values()) {
    const before = pairs.map(([b]) => b).sort(compareOrder);
    const after = pairs.map(([, a]) => a).sort(compareOrder);
    const kept = longestCommonSubsequence(
      before.map((e) => e.lineageId),
      after.map((e) => e.lineageId)
    );
    moved.push(...after.filter((e) => !kept.has(e.lineageId)));
  }
  return moved;
};

const KIND_RANK = new Map<string, number>(
  [...TREE_ENTITY_KINDS, ...TREE_RELATION_KINDS].map((kind, i) => [kind, i])
);

const CHANGE_RANK: Record<TreeChange["change"], number> = {
  added: 0,
  moved: 1,
  changed: 2,
  archived: 3,
  removed: 4,
};

const sortKey = (change: TreeChange) =>
  "relation" in change
    ? ([
        KIND_RANK.get(change.relation) ?? 0,
        CHANGE_RANK[change.change],
        `${change.from} ${change.to}`,
      ] as const)
    : ([
        KIND_RANK.get(change.entity) ?? 0,
        CHANGE_RANK[change.change],
        change.lineageId,
      ] as const);

const byKindThenChange = (a: TreeChange, b: TreeChange) => {
  const [ka, ca, la] = sortKey(a);
  const [kb, cb, lb] = sortKey(b);
  return ka - kb || ca - cb || (la < lb ? -1 : la > lb ? 1 : 0);
};

export const relationKey = (r: TreeRelation) => `${r.kind}:${r.from}:${r.to}`;

export const RELATION_ENDS: Record<
  TreeRelationKind,
  readonly [TreeEntityKind, TreeEntityKind]
> = {
  learningGoalDependency: ["learningGoal", "learningGoal"],
  lessonDependency: ["lesson", "lesson"],
  chapterLearningGoal: ["chapter", "learningGoal"],
};

export const liveRelations = (
  relations: ReadonlyArray<TreeRelation>,
  live: ReadonlyMap<string, TreeEntity>
) =>
  new Map(
    relations
      .filter((r) => {
        const [fromKind, toKind] = RELATION_ENDS[r.kind];
        return (
          live.has(entityKey(fromKind, r.from)) &&
          live.has(entityKey(toKind, r.to))
        );
      })
      .map((r) => [relationKey(r), r])
  );

export const diffTrees = (
  before: TreeSnapshot,
  after: TreeSnapshot
): TreeChange[] => {
  const was = liveByKey(before);
  const now = liveByKey(after);
  const entityChanges: TreeChange[] = [];
  const stayed: Array<readonly [TreeEntity, TreeEntity]> = [];

  for (const [key, entity] of now) {
    const old = was.get(key);
    if (old === undefined) {
      entityChanges.push({ ...refOf(entity), change: "added" });
      continue;
    }
    if (old.parent !== entity.parent) {
      entityChanges.push({
        ...refOf(entity),
        change: "moved",
        how: "parent",
        from: old.parent,
        to: entity.parent,
      });
    } else {
      stayed.push([old, entity]);
    }
    const names = new Set([
      ...Object.keys(old.fields),
      ...Object.keys(entity.fields),
    ]);
    const fields = [...names]
      .filter((name) => old.fields[name] !== entity.fields[name])
      .sort();
    if (fields.length > 0) {
      entityChanges.push({ ...refOf(entity), change: "changed", fields });
    }
  }
  for (const [key, entity] of was) {
    if (!now.has(key))
      entityChanges.push({ ...refOf(entity), change: "archived" });
  }

  for (const entity of reordered(stayed)) {
    entityChanges.push({
      ...refOf(entity),
      change: "moved",
      how: "order",
      from: entity.parent,
      to: entity.parent,
    });
  }

  const changes = withoutFolded(
    entityChanges,
    (key) => now.get(key) ?? was.get(key)
  );
  const wasRelated = liveRelations(before.relations, was);
  const nowRelated = liveRelations(after.relations, now);
  for (const [key, relation] of nowRelated) {
    if (!wasRelated.has(key)) {
      changes.push({
        relation: relation.kind,
        change: "added",
        from: relation.from,
        to: relation.to,
      });
    }
  }
  for (const [key, relation] of wasRelated) {
    if (!nowRelated.has(key)) {
      changes.push({
        relation: relation.kind,
        change: "removed",
        from: relation.from,
        to: relation.to,
      });
    }
  }

  return changes.sort(byKindThenChange);
};

export const countChangedEntities = (changes: ReadonlyArray<TreeChange>) =>
  new Set(
    changes.map((c) =>
      "relation" in c
        ? `${c.relation}:${c.from}:${c.to}`
        : entityKey(c.entity, c.lineageId)
    )
  ).size;
