import { describe, expect, it } from "vitest";
import {
  countChangedEntities,
  diffTrees,
  EMPTY_TREE,
  TREE_ENTITY_KINDS,
  TREE_RELATION_KINDS,
  type TreeEntity,
  type TreeEntityKind,
  type TreeSnapshot,
} from "./tree-diff.js";

const entity = (
  kind: TreeEntityKind,
  lineageId: string,
  more: Partial<TreeEntity> = {}
): TreeEntity => ({
  kind,
  lineageId,
  id: `${lineageId}-row`,
  label: lineageId,
  parent: "p1",
  order: 1,
  live: true,
  fields: { title: "Title" },
  ...more,
});

const tree = (...entities: TreeEntity[]): TreeSnapshot => ({
  entities,
  relations: [],
});

describe.each(TREE_ENTITY_KINDS)("Tree Diff of a %s", (kind) => {
  const base = entity(kind, "a");

  it("finds nothing between a tree and itself", () => {
    expect(diffTrees(tree(base), tree(base))).toEqual([]);
  });

  it("finds it added", () => {
    expect(diffTrees(EMPTY_TREE, tree(base))).toEqual([
      {
        entity: kind,
        lineageId: "a",
        id: "a-row",
        label: "a",
        change: "added",
      },
    ]);
  });

  it("finds it archived, whether the row is gone or flagged archived", () => {
    const archived = [
      {
        entity: kind,
        lineageId: "a",
        id: "a-row",
        label: "a",
        change: "archived",
      },
    ];
    expect(diffTrees(tree(base), EMPTY_TREE)).toEqual(archived);
    expect(diffTrees(tree(base), tree({ ...base, live: false }))).toEqual(
      archived
    );
  });

  it("finds it moved to another parent", () => {
    expect(diffTrees(tree(base), tree({ ...base, parent: "p2" }))).toEqual([
      expect.objectContaining({
        entity: kind,
        change: "moved",
        how: "parent",
        from: "p1",
        to: "p2",
      }),
    ]);
  });

  it("finds it moved among its siblings", () => {
    const b = entity(kind, "b", { order: 2 });
    const changes = diffTrees(tree(base, b), tree({ ...base, order: 3 }, b));
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      entity: kind,
      change: "moved",
      how: "order",
    });
  });

  it("finds its fields changed, by name", () => {
    expect(
      diffTrees(
        tree(base),
        tree({ ...base, id: "other-row", fields: { title: "New", extra: "1" } })
      )
    ).toEqual([
      {
        entity: kind,
        lineageId: "a",
        id: "other-row",
        label: "a",
        change: "changed",
        fields: ["extra", "title"],
      },
    ]);
  });

  it("counts an edit then its undo as zero", () => {
    const edited = tree({ ...base, fields: { title: "Edited" } });
    expect(countChangedEntities(diffTrees(tree(base), edited))).toBe(1);
    const undone = tree({ ...base, id: "a-row", fields: { title: "Title" } });
    expect(countChangedEntities(diffTrees(tree(base), undone))).toBe(0);
  });
});

describe.each(TREE_RELATION_KINDS)("Tree Diff of a %s", (kind) => {
  const ends = {
    learningGoalDependency: ["learningGoal", "learningGoal"],
    lessonDependency: ["lesson", "lesson"],
    chapterLearningGoal: ["chapter", "learningGoal"],
  } as const;
  const [fromKind, toKind] = ends[kind];
  const x = entity(fromKind, "x");
  const y = entity(toKind, "y");
  const related: TreeSnapshot = {
    entities: [x, y],
    relations: [{ kind, from: "x", to: "y" }],
  };
  const unrelated = tree(x, y);

  it("finds it added and removed by its Lineage pair", () => {
    expect(diffTrees(unrelated, related)).toEqual([
      { relation: kind, change: "added", from: "x", to: "y" },
    ]);
    expect(diffTrees(related, unrelated)).toEqual([
      { relation: kind, change: "removed", from: "x", to: "y" },
    ]);
    expect(diffTrees(related, related)).toEqual([]);
  });

  it("removes it with an archived end, as a Commit drops the row", () => {
    const archivedEnd = { ...y, live: false };
    const archived = { ...related, entities: [x, archivedEnd] };
    const committed = tree(x);
    const removed = [
      expect.objectContaining({ entity: toKind, change: "archived" }),
      { relation: kind, change: "removed", from: "x", to: "y" },
    ];
    expect(diffTrees(related, archived)).toEqual(removed);
    expect(diffTrees(related, committed)).toEqual(removed);
    expect(diffTrees(archived, committed)).toEqual([]);
  });
});

describe("Tree Diff order moves", () => {
  const clip = (lineageId: string, order: string) =>
    entity("clip", lineageId, { order });

  it("moves nobody when a sibling is inserted or archived", () => {
    const before = tree(clip("a", "a0"), clip("b", "a1"), clip("c", "a2"));
    const inserted = tree(
      clip("a", "a0"),
      clip("x", "a0V"),
      clip("b", "a1"),
      clip("c", "a2")
    );
    expect(diffTrees(before, inserted).map((c) => c.change)).toEqual(["added"]);
    const archived = tree(clip("a", "a0"), clip("c", "a2"));
    expect(diffTrees(before, archived).map((c) => c.change)).toEqual([
      "archived",
    ]);
  });

  it("moves one of a swapped pair, and none after a move and back", () => {
    const before = tree(clip("a", "a0"), clip("b", "a1"));
    expect(
      diffTrees(before, tree(clip("a", "a2"), clip("b", "a1"))).filter(
        (c) => c.change === "moved"
      )
    ).toHaveLength(1);
    expect(diffTrees(before, tree(clip("a", "Zz"), clip("b", "a1")))).toEqual(
      []
    );
  });

  it("does not order a kind with no order", () => {
    const video = (lineageId: string) =>
      entity("video", lineageId, { order: null });
    expect(
      diffTrees(tree(video("a"), video("b")), tree(video("b"), video("a")))
    ).toEqual([]);
  });
});

describe("Tree Diff counts", () => {
  it("counts an entity both moved and changed once", () => {
    const before = tree(entity("lesson", "l"));
    const after = tree(
      entity("lesson", "l", { parent: "p2", fields: { title: "New" } })
    );
    const changes = diffTrees(before, after);
    expect(changes.map((c) => c.change)).toEqual(["moved", "changed"]);
    expect(countChangedEntities(changes)).toBe(1);
  });

  it("counts a restored entity as added", () => {
    const archived = tree(entity("section", "s", { live: false }));
    expect(
      diffTrees(archived, tree(entity("section", "s"))).map((c) => c.change)
    ).toEqual(["added"]);
  });

  it("matches the same Lineage across kinds apart", () => {
    const changes = diffTrees(
      tree(entity("lesson", "same")),
      tree(entity("video", "same"))
    );
    expect(
      changes.map((c) => "entity" in c && `${c.entity} ${c.change}`)
    ).toEqual(["lesson archived", "video added"]);
  });
});

describe("Tree Diff of a subtree", () => {
  const lesson = entity("lesson", "l", { parent: "s" });
  const video = entity("video", "v", { parent: "l", order: null });
  const clip = entity("clip", "c", { parent: "v", order: "a0" });

  it("counts archiving a Lesson as one change, though its Videos stay unflagged", () => {
    const before = tree(lesson, video, clip);
    const archived = diffTrees(
      before,
      tree({ ...lesson, live: false }, video, clip)
    );
    expect(archived).toEqual([
      expect.objectContaining({ entity: "lesson", change: "archived" }),
    ]);
    expect(diffTrees(before, EMPTY_TREE)).toEqual(archived);
  });

  it("counts adding a Video with its Clips as one change", () => {
    expect(diffTrees(tree(lesson), tree(lesson, video, clip))).toEqual([
      expect.objectContaining({ entity: "video", change: "added" }),
    ]);
  });

  it("ignores edits inside an archived entity", () => {
    expect(
      diffTrees(
        tree({ ...video, live: false }, clip),
        tree({ ...video, live: false }, { ...clip, fields: { text: "x" } })
      )
    ).toEqual([]);
  });

  it("keeps a Learning Goal whose Lesson is archived", () => {
    const goal = entity("learningGoal", "g", { parent: "l" });
    expect(
      diffTrees(tree(lesson, goal), tree({ ...lesson, live: false }, goal))
    ).toEqual([
      expect.objectContaining({ entity: "lesson", change: "archived" }),
    ]);
  });
});
