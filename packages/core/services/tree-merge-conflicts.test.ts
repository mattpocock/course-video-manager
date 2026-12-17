import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  entityKey,
  liveByKey,
  type TreeEntity,
  type TreeEntityKind,
  type TreeRelation,
  type TreeSnapshot,
} from "./tree-diff.js";
import { mergeTrees } from "./tree-merge.js";
import {
  findLoop,
  takeSide,
  takeValue,
  unwritable,
  type MergeConflict,
} from "./tree-merge-choice.js";

const text = (value: string) => JSON.stringify(value);

const entity = (
  kind: TreeEntityKind,
  lineageId: string,
  more: Partial<TreeEntity> = {}
): TreeEntity => ({
  kind,
  lineageId,
  id: `${lineageId}-row`,
  label: lineageId,
  parent: null,
  order: 1,
  live: true,
  fields: { title: text(lineageId) },
  ...more,
});

const tree = (
  entities: TreeEntity[],
  relations: TreeRelation[] = []
): TreeSnapshot => ({ entities, relations });

const sections = [
  entity("section", "s1", { order: 1 }),
  entity("section", "s2", { order: 2 }),
];

const lesson = (lineageId: string, more: Partial<TreeEntity> = {}) =>
  entity("lesson", lineageId, { parent: "s1", ...more });

const at = (t: TreeSnapshot, kind: TreeEntityKind, lineageId: string) =>
  liveByKey(t).get(entityKey(kind, lineageId));

const dep = (from: string, to: string): TreeRelation => ({
  kind: "learningGoalDependency",
  from,
  to,
});

const edges = (t: TreeSnapshot) =>
  t.relations.map((r) => `${r.from}>${r.to}`).sort();

const only = (conflicts: ReadonlyArray<MergeConflict>) => {
  expect(conflicts).toHaveLength(1);
  const [conflict] = conflicts;
  if (conflict === undefined) throw new Error("no Conflict");
  return conflict;
};

const threeLessons = tree([
  ...sections,
  lesson("l1", { order: 1 }),
  lesson("l2", { order: 2 }),
  lesson("l3", { order: 3 }),
]);

describe("each Conflict rule, with the merged tree keeping ours", () => {
  it("field: the same field changed on both sides", () => {
    const base = tree([lesson("l1")]);
    const ours = tree([lesson("l1", { fields: { title: text("A") } })]);
    const theirs = tree([lesson("l1", { fields: { title: text("B") } })]);
    const result = mergeTrees(base, ours, theirs);
    expect(only(result.conflicts)).toMatchObject({
      rule: "field",
      field: "title",
      base: text("l1"),
      ours: text("A"),
      theirs: text("B"),
    });
    expect(at(result.merged, "lesson", "l1")?.fields.title).toBe(text("A"));
  });

  it("text: overlapping hunks of a text field", () => {
    const body = (lines: string) =>
      lesson("l1", { fields: { title: text("l1"), body: text(lines) } });
    const result = mergeTrees(
      tree([body("a\nb\nc")]),
      tree([body("a\nB\nc")]),
      tree([body("a\nX\nc")])
    );
    expect(only(result.conflicts)).toMatchObject({
      rule: "text",
      field: "body",
    });
    expect(at(result.merged, "lesson", "l1")?.fields.body).toBe(
      text("a\nB\nc")
    );
  });

  it("move: move against move", () => {
    const base = tree([...sections, lesson("l1")]);
    const ours = tree([...sections, lesson("l1", { order: 7 })]);
    const theirs = tree([...sections, lesson("l1", { parent: "s2" })]);
    const result = mergeTrees(base, ours, theirs);
    expect(only(result.conflicts)).toMatchObject({
      rule: "move",
      field: "position",
      ours: JSON.stringify(["s1", 7]),
      theirs: JSON.stringify(["s2", 1]),
    });
    expect(at(result.merged, "lesson", "l1")).toMatchObject({
      parent: "s1",
      order: 7,
    });
  });

  it("neighbour: an insert next to a lesson the other side moved", () => {
    const ours = tree([
      ...threeLessons.entities,
      lesson("new", { order: 1.5 }),
    ]);
    const theirs = tree([
      ...sections,
      lesson("l1", { order: 1 }),
      lesson("l2", { parent: "s2", order: 1 }),
      lesson("l3", { order: 3 }),
    ]);
    const result = mergeTrees(threeLessons, ours, theirs);
    expect(only(result.conflicts)).toMatchObject({
      rule: "neighbour",
      lineageId: "l2",
      field: "position",
      base: JSON.stringify(["s1", 2]),
      ours: JSON.stringify(["s1", 2]),
      theirs: JSON.stringify(["s2", 1]),
    });
    expect(at(result.merged, "lesson", "l2")).toMatchObject({
      parent: "s1",
      order: 2,
    });
    expect(at(result.merged, "lesson", "new")).toBeDefined();
  });

  it("neighbour: an insert next to a lesson the other side archived", () => {
    const ours = tree([
      ...sections,
      lesson("l1", { order: 1 }),
      lesson("l2", { order: 2, live: false }),
      lesson("l3", { order: 3 }),
    ]);
    const theirs = tree([
      ...threeLessons.entities,
      lesson("new", { order: 2.5 }),
    ]);
    const result = mergeTrees(threeLessons, ours, theirs);
    expect(only(result.conflicts)).toMatchObject({
      rule: "neighbour",
      lineageId: "l2",
      field: "archived",
      ours: text("archived"),
      theirs: text("live"),
    });
    expect(at(result.merged, "lesson", "l2")).toBeUndefined();
    expect(at(result.merged, "lesson", "new")).toBeDefined();
  });

  it("gap: two inserts into the same gap, reported on main's", () => {
    const ours = tree([...threeLessons.entities, lesson("o", { order: 1.5 })]);
    const theirs = tree([
      ...threeLessons.entities,
      lesson("t", { order: 1.7 }),
    ]);
    const result = mergeTrees(threeLessons, ours, theirs);
    expect(only(result.conflicts)).toMatchObject({
      rule: "gap",
      lineageId: "t",
      field: "position",
      base: null,
      ours: null,
      theirs: JSON.stringify(["s1", 1.7]),
    });
    expect(at(result.merged, "lesson", "o")).toBeDefined();
    expect(at(result.merged, "lesson", "t")).toBeUndefined();
  });

  it("archive: an archive against an edit keeps the edit when ours made it", () => {
    const video = entity("video", "v1", { parent: "l1", order: null });
    const base = tree([...sections, lesson("l1"), video]);
    const ours = tree([
      ...sections,
      lesson("l1", { fields: { title: text("Edited") } }),
      video,
    ]);
    const theirs = tree([...sections, lesson("l1", { live: false }), video]);
    const result = mergeTrees(base, ours, theirs);
    expect(only(result.conflicts)).toMatchObject({
      rule: "archive",
      field: "archived",
      ours: text("changed"),
      theirs: text("archived"),
    });
    expect(at(result.merged, "lesson", "l1")?.fields.title).toBe(
      text("Edited")
    );
    expect(at(result.merged, "video", "v1")).toBeDefined();
  });

  it("cycle: dependencies that loop only when combined, naming the loop", () => {
    const goals = ["g1", "g2", "g3"].map((g) => entity("learningGoal", g));
    const base = tree(goals, [dep("g1", "g2")]);
    const ours = tree(goals, [dep("g1", "g2"), dep("g2", "g3")]);
    const theirs = tree(goals, [dep("g1", "g2"), dep("g3", "g1")]);
    const result = mergeTrees(base, ours, theirs);
    expect(only(result.conflicts)).toMatchObject({
      rule: "cycle",
      kind: "learningGoalDependency",
      lineageId: "g1 -> g2 -> g3 -> g1",
      ours: JSON.stringify([
        ["g1", "g2"],
        ["g2", "g3"],
      ]),
      theirs: JSON.stringify([
        ["g1", "g2"],
        ["g3", "g1"],
      ]),
    });
    expect(edges(result.merged)).toEqual(["g1>g2", "g2>g3"]);
  });

  it("cycle: a loop one side already holds on its own is not the merge's", () => {
    const goals = ["g1", "g2", "g3"].map((g) => entity("learningGoal", g));
    const loop = [dep("g1", "g2"), dep("g2", "g1")];
    const base = tree(goals, []);
    const theirs = tree(goals, loop);
    const result = mergeTrees(base, tree(goals, []), theirs);
    expect(result.conflicts).toEqual([]);
    expect(edges(result.merged)).toEqual(["g1>g2", "g2>g1"]);
  });
});

describe("resolving a Conflict on the merged tree", () => {
  it("takes main's value of a field", () => {
    const base = tree([lesson("l1")]);
    const theirs = tree([lesson("l1", { fields: { title: text("B") } })]);
    const result = mergeTrees(
      base,
      tree([lesson("l1", { fields: { title: text("A") } })]),
      theirs
    );
    const settled = takeSide(result.merged, only(result.conflicts), theirs);
    expect(at(settled, "lesson", "l1")?.fields.title).toBe(text("B"));
  });

  it("takes main's insert from a gap, or a place of your own", () => {
    const ours = tree([...threeLessons.entities, lesson("o", { order: 1.5 })]);
    const theirs = tree([
      ...threeLessons.entities,
      lesson("t", { order: 1.7 }),
      entity("video", "tv", { parent: "t", order: null }),
    ]);
    const result = mergeTrees(threeLessons, ours, theirs);
    const conflict = only(result.conflicts);
    const taken = takeSide(result.merged, conflict, theirs);
    expect(at(taken, "lesson", "t")).toMatchObject({ order: 1.7 });
    expect(at(taken, "video", "tv")).toBeDefined();
    const placed = takeValue(result.merged, conflict, ["s2", 9], theirs);
    expect(placed.ok && at(placed.tree, "lesson", "t")).toMatchObject({
      parent: "s2",
      order: 9,
    });
  });

  it("takes main's archive, or brings back what main kept", () => {
    const base = tree([...sections, lesson("l1")]);
    const ours = tree([...sections, lesson("l1", { live: false })]);
    const theirs = tree([
      ...sections,
      lesson("l1", { fields: { title: text("Kept") } }),
    ]);
    const result = mergeTrees(base, ours, theirs);
    expect(at(result.merged, "lesson", "l1")).toBeUndefined();
    const back = takeSide(result.merged, only(result.conflicts), theirs);
    expect(at(back, "lesson", "l1")?.fields.title).toBe(text("Kept"));
  });

  it("takes main's side of a loop, dropping the Branch's edge", () => {
    const goals = ["g1", "g2", "g3"].map((g) => entity("learningGoal", g));
    const base = tree(goals, [dep("g1", "g2")]);
    const ours = tree(goals, [dep("g1", "g2"), dep("g2", "g3")]);
    const theirs = tree(goals, [dep("g1", "g2"), dep("g3", "g1")]);
    const result = mergeTrees(base, ours, theirs);
    const settled = takeSide(result.merged, only(result.conflicts), theirs);
    expect(edges(settled)).toEqual(["g1>g2", "g3>g1"]);
    expect(unwritable(settled)).toBeNull();
  });

  it("writes a value of your own into a field, and refuses one for an archive", () => {
    const base = tree([lesson("l1")]);
    const result = mergeTrees(
      base,
      tree([lesson("l1", { fields: { title: text("A") } })]),
      tree([lesson("l1", { fields: { title: text("B") } })])
    );
    const edited = takeValue(result.merged, only(result.conflicts), "C", base);
    expect(edited.ok && at(edited.tree, "lesson", "l1")?.fields.title).toBe(
      text("C")
    );

    const archived = mergeTrees(
      base,
      tree([]),
      tree([lesson("l1", { fields: { title: text("B") } })])
    );
    expect(
      takeValue(archived.merged, only(archived.conflicts), "x", base)
    ).toMatchObject({ ok: false });
  });

  it("names a loop a settled tree would close", () => {
    const goals = ["g1", "g2"].map((g) => entity("learningGoal", g));
    expect(unwritable(tree(goals, [dep("g1", "g2"), dep("g2", "g1")]))).toBe(
      "that closes a loop of learningGoalDependency: g1 -> g2 -> g1"
    );
    const held = tree(goals, [dep("g1", "g2"), dep("g2", "g1")]);
    expect(unwritable(held, held)).toBeNull();
  });
});

const GOALS = ["g1", "g2", "g3", "g4", "g5"];
const goalTree = (relations: TreeRelation[]) =>
  tree(
    GOALS.map((g) => entity("learningGoal", g)),
    relations
  );

const edgeArb = fc
  .tuple(fc.constantFrom(...GOALS), fc.constantFrom(...GOALS))
  .filter(([from, to]) => from !== to)
  .map(([from, to]) => dep(from, to));

const acyclicEdges = fc
  .uniqueArray(edgeArb, {
    maxLength: 8,
    selector: (r) => `${r.from}>${r.to}`,
  })
  .filter((relations) => findLoop(goalTree(relations)) === null);

describe("dependency graphs", () => {
  it("never merge into a cycle", () => {
    fc.assert(
      fc.property(
        acyclicEdges,
        acyclicEdges,
        acyclicEdges,
        (base, ours, theirs) => {
          const result = mergeTrees(
            goalTree(base),
            goalTree(ours),
            goalTree(theirs)
          );
          expect(findLoop(result.merged)).toBeNull();
        }
      ),
      { numRuns: 300 }
    );
  });
});
