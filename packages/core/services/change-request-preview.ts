import {
  compareOrder,
  diffTrees,
  entityKey,
  liveByKey,
  parentKeyOf,
  type TreeEntity,
  type TreeSnapshot,
} from "./tree-diff.js";

export type PreviewKind = "section" | "lesson" | "video" | "clip";

export interface PreviewNode {
  readonly kind: PreviewKind;
  readonly lineageId: string;
  readonly id: string;
  readonly label: string;
  readonly change: "added" | "moved" | "changed" | null;
  readonly children: readonly PreviewNode[];
}

const isShown = (kind: string): kind is PreviewKind =>
  kind === "section" ||
  kind === "lesson" ||
  kind === "video" ||
  kind === "clip";

type ShownEntity = TreeEntity & { readonly kind: PreviewKind };

const isShownEntity = (entity: TreeEntity): entity is ShownEntity =>
  isShown(entity.kind);

const RANK = { added: 0, moved: 1, changed: 2 } as const;

const changesOf = (main: TreeSnapshot, merged: TreeSnapshot) => {
  const byKey = new Map<string, PreviewNode["change"]>();
  for (const change of diffTrees(main, merged)) {
    if (!("entity" in change) || change.change === "archived") continue;
    const key = entityKey(change.entity, change.lineageId);
    const known = byKey.get(key);
    if (known === undefined || known === null) {
      byKey.set(key, change.change);
    } else if (RANK[change.change] < RANK[known]) {
      byKey.set(key, change.change);
    }
  }
  return byKey;
};

export const mergedOrderPreview = (
  main: TreeSnapshot,
  merged: TreeSnapshot
): PreviewNode[] => {
  const live = [...liveByKey(merged).values()].filter(isShownEntity);
  const changes = changesOf(main, merged);
  const childrenOf = new Map<string | null, ShownEntity[]>();
  for (const entity of live) {
    const parent = parentKeyOf(entity);
    childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), entity]);
  }
  const build = (parent: string | null, parentAdded: boolean): PreviewNode[] =>
    [...(childrenOf.get(parent) ?? [])].sort(compareOrder).map((entity) => {
      const key = entityKey(entity.kind, entity.lineageId);
      const change = changes.get(key) ?? (parentAdded ? "added" : null);
      return {
        kind: entity.kind,
        lineageId: entity.lineageId,
        id: entity.id,
        label: entity.label,
        change,
        children: build(key, change === "added"),
      };
    });
  return build(null, false);
};
