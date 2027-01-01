import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  entityKey,
  liveByKey,
  liveRelations,
  type TreeEntity,
  type TreeEntityKind,
  type TreeRelation,
  type TreeSnapshot,
} from "./tree-diff.js";
import { mergeLines, mergeTrees, type MergeResult } from "./tree-merge.js";
import { findLoop } from "./tree-merge-choice.js";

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

const lesson = (lineageId: string, more: Partial<TreeEntity> = {}) =>
  entity("lesson", lineageId, { parent: "s1", ...more });

const sections = [
  entity("section", "s1", { order: 1 }),
  entity("section", "s2", { order: 2 }),
];

const shape = (result: MergeResult) =>
  Object.fromEntries(
    result.merged.entities.map((e) => [
      entityKey(e.kind, e.lineageId),
      { parent: e.parent, order: e.order, fields: e.fields },
    ])
  );

const clean = (result: MergeResult) => {
  expect(result.conflicts).toEqual([]);
  return shape(result);
};

describe("mergeLines", () => {
  const base = "intro\n\nmiddle\n\nend";

  it("keeps both sides' edits to different paragraphs", () => {
    expect(
      mergeLines(base, "INTRO\n\nmiddle\n\nend", "intro\n\nmiddle\n\nEND")
    ).toBe("INTRO\n\nmiddle\n\nEND");
  });

  it("keeps an insert on one side and an edit on the other", () => {
    expect(
      mergeLines(
        base,
        "intro\n\nnew\n\nmiddle\n\nend",
        "intro\n\nmiddle\n\nEnd!"
      )
    ).toBe("intro\n\nnew\n\nmiddle\n\nEnd!");
  });

  it("applies the same edit made on both sides once", () => {
    expect(
      mergeLines(base, "intro\n\nMIDDLE\n\nend", "intro\n\nMIDDLE\n\nend")
    ).toBe("intro\n\nMIDDLE\n\nend");
  });

  it("refuses two different edits of the same line", () => {
    expect(
      mergeLines(base, "intro\n\nours\n\nend", "intro\n\ntheirs\n\nend")
    ).toBeNull();
  });

  it("refuses edits of adjacent lines, as git does", () => {
    expect(mergeLines("a\nb\nc\nd", "a\nB\nc\nd", "a\nb\nC\nd")).toBeNull();
  });
});

describe("mergeTrees: clean merges", () => {
  it("applies edits of different fields from each side", () => {
    const base = tree([
      ...sections,
      lesson("l1", { fields: { title: text("Old"), icon: text("a") } }),
    ]);
    const ours = tree([
      ...sections,
      lesson("l1", { fields: { title: text("New"), icon: text("a") } }),
    ]);
    const theirs = tree([
      ...sections,
      lesson("l1", { fields: { title: text("Old"), icon: text("b") } }),
    ]);
    expect(clean(mergeTrees(base, ours, theirs))["lesson:l1"]).toEqual({
      parent: "s1",
      order: 1,
      fields: { title: text("New"), icon: text("b") },
    });
  });

  it("applies a move on one side and an edit on the other", () => {
    const base = tree([...sections, lesson("l1")]);
    const ours = tree([...sections, lesson("l1", { parent: "s2", order: 5 })]);
    const theirs = tree([
      ...sections,
      lesson("l1", { fields: { title: text("Renamed") } }),
    ]);
    const merged = clean(mergeTrees(base, ours, theirs));
    expect(merged["lesson:l1"]).toEqual({
      parent: "s2",
      order: 5,
      fields: { title: text("Renamed") },
    });
    expect(clean(mergeTrees(base, theirs, ours))["lesson:l1"]).toEqual(
      merged["lesson:l1"]
    );
  });

  it("keeps inserts each side made in different gaps", () => {
    const base = tree([
      ...sections,
      lesson("l1", { order: 1 }),
      lesson("l2", { order: 2 }),
      lesson("l3", { order: 3 }),
    ]);
    const ours = tree([...base.entities, lesson("ours", { order: 1.5 })]);
    const theirs = tree([...base.entities, lesson("theirs", { order: 2.5 })]);
    const merged = clean(mergeTrees(base, ours, theirs));
    expect(merged["lesson:ours"]).toMatchObject({ parent: "s1", order: 1.5 });
    expect(merged["lesson:theirs"]).toMatchObject({ parent: "s1", order: 2.5 });
    expect(Object.keys(merged)).toHaveLength(7);
  });

  it("merges a text field line by line", () => {
    const script = (lines: string[]) =>
      entity("video", "v1", {
        parent: "l1",
        order: null,
        fields: { title: text("v1"), script: text(lines.join("\n")) },
      });
    const base = tree([script(["Hello", "", "Middle", "", "Bye"])]);
    const ours = tree([script(["Hello there", "", "Middle", "", "Bye"])]);
    const theirs = tree([script(["Hello", "", "Middle", "", "Goodbye"])]);
    expect(clean(mergeTrees(base, ours, theirs))["video:v1"]?.fields).toEqual({
      title: text("v1"),
      script: text("Hello there\n\nMiddle\n\nGoodbye"),
    });
  });

  it("archives what one side archived and the other left alone", () => {
    const base = tree([...sections, lesson("l1"), lesson("l2", { order: 2 })]);
    const ours = tree([
      ...sections,
      lesson("l1", { live: false }),
      lesson("l2", { order: 2 }),
    ]);
    const theirs = tree([
      ...sections,
      lesson("l1"),
      lesson("l2", { order: 2, fields: { title: text("L2!") } }),
    ]);
    const merged = clean(mergeTrees(base, ours, theirs));
    expect(merged["lesson:l1"]).toBeUndefined();
    expect(merged["lesson:l2"]?.fields).toEqual({ title: text("L2!") });
  });

  it("keeps rows inside an entity the other side added", () => {
    const video = entity("video", "v1", { parent: "l9", order: null });
    const clip = entity("clip", "c1", { parent: "v1" });
    const base = tree([...sections]);
    const theirs = tree([...sections, lesson("l9"), video, clip]);
    expect(Object.keys(clean(mergeTrees(base, base, theirs))).sort()).toEqual([
      "clip:c1",
      "lesson:l9",
      "section:s1",
      "section:s2",
      "video:v1",
    ]);
  });

  it("keeps a relation both kept, adds one either added, drops one either removed", () => {
    const goals = ["g1", "g2", "g3", "g4"].map((g) =>
      entity("learningGoal", g)
    );
    const dep = (from: string, to: string): TreeRelation => ({
      kind: "learningGoalDependency",
      from,
      to,
    });
    const base = tree(goals, [dep("g1", "g2"), dep("g2", "g3")]);
    const ours = tree(goals, [dep("g1", "g2"), dep("g1", "g3")]);
    const theirs = tree(goals, [
      dep("g1", "g2"),
      dep("g2", "g3"),
      dep("g3", "g4"),
    ]);
    const result = mergeTrees(base, ours, theirs);
    expect(result.conflicts).toEqual([]);
    expect(
      result.merged.relations.map((r) => `${r.from}>${r.to}`).sort()
    ).toEqual(["g1>g2", "g1>g3", "g3>g4"]);
  });
});

describe("mergeTrees: overlaps are Conflicts", () => {
  it("reports the same field changed to different values", () => {
    const base = tree([lesson("l1")]);
    const ours = tree([lesson("l1", { fields: { title: text("A") } })]);
    const theirs = tree([lesson("l1", { fields: { title: text("B") } })]);
    expect(mergeTrees(base, ours, theirs).conflicts).toEqual([
      {
        rule: "field",
        kind: "lesson",
        lineageId: "l1",
        label: "l1",
        field: "title",
        base: text("l1"),
        ours: text("A"),
        theirs: text("B"),
      },
    ]);
  });

  it("reports overlapping text edits", () => {
    const base = tree([lesson("l1", { fields: { title: text("a\nb") } })]);
    const ours = tree([lesson("l1", { fields: { title: text("a\nB") } })]);
    const theirs = tree([lesson("l1", { fields: { title: text("a\nC") } })]);
    expect(mergeTrees(base, ours, theirs).conflicts).toMatchObject([
      { rule: "text", lineageId: "l1", field: "title" },
    ]);
  });

  it("reports two different moves of one entity", () => {
    const base = tree([...sections, lesson("l1")]);
    const ours = tree([...sections, lesson("l1", { order: 7 })]);
    const theirs = tree([...sections, lesson("l1", { parent: "s2" })]);
    expect(mergeTrees(base, ours, theirs).conflicts).toMatchObject([
      { lineageId: "l1", field: "position" },
    ]);
  });

  it("reports an archive against an edit", () => {
    const base = tree([lesson("l1")]);
    const ours = tree([]);
    const theirs = tree([lesson("l1", { fields: { title: text("Edited") } })]);
    expect(mergeTrees(base, ours, theirs).conflicts).toEqual([
      {
        rule: "archive",
        kind: "lesson",
        lineageId: "l1",
        label: "l1",
        field: "archived",
        base: text("live"),
        ours: text("archived"),
        theirs: text("changed"),
      },
    ]);
  });

  it("reports a row added inside an entity the other side archived", () => {
    const video = entity("video", "v1", { parent: "l1", order: null });
    const base = tree([video]);
    const ours = tree([]);
    const theirs = tree([video, entity("clip", "c1", { parent: "v1" })]);
    expect(mergeTrees(base, ours, theirs).conflicts).toMatchObject([
      { kind: "clip", lineageId: "c1", field: "parent" },
    ]);
  });

  it("reports a row added inside an entity archived against an edit", () => {
    const section = entity("section", "s1");
    const base = tree([section]);
    const ours = tree([{ ...section, live: false }]);
    const theirs = tree([
      { ...section, fields: { title: text("renamed") } },
      lesson("l1"),
    ]);
    expect(mergeTrees(base, ours, theirs).conflicts).toMatchObject([
      { kind: "section", lineageId: "s1", field: "archived" },
      { kind: "lesson", lineageId: "l1", field: "parent" },
    ]);
  });

  it("reports, and keeps, a row moved into an entity archived against an edit", () => {
    const [s1, s2] = [entity("section", "s1"), entity("section", "s2")];
    const base = tree([s1, s2, lesson("l1")]);
    const ours = tree([s1, { ...s2, live: false }, lesson("l1")]);
    const theirs = tree([
      s1,
      { ...s2, fields: { title: text("renamed") } },
      lesson("l1", { parent: "s2" }),
    ]);
    const result = mergeTrees(base, ours, theirs);
    expect(result.conflicts).toMatchObject([
      { kind: "section", lineageId: "s2", field: "archived" },
      { kind: "lesson", lineageId: "l1", field: "parent" },
    ]);
    expect(shape(result)["lesson:l1"]).toMatchObject({ parent: "s1" });
  });

  it("reports a relation added to an entity the other side archived", () => {
    const goals = ["g1", "g2"].map((g) => entity("learningGoal", g));
    const base = tree(goals);
    const ours = tree(goals.slice(0, 1));
    const theirs = tree(goals, [
      { kind: "learningGoalDependency", from: "g1", to: "g2" },
    ]);
    expect(mergeTrees(base, ours, theirs).conflicts).toMatchObject([
      { kind: "learningGoalDependency", field: "end" },
    ]);
  });
});

const SECTIONS = ["s1", "s2", "s3"];
const LESSONS = ["l1", "l2", "l3", "l4"];
const GOALS = ["g1", "g2", "g3"];

const baseTree = (): TreeSnapshot => ({
  entities: [
    ...SECTIONS.map((s, i) => entity("section", s, { order: i + 1 })),
    ...LESSONS.map((l, i) =>
      entity("lesson", l, {
        parent: SECTIONS[i % SECTIONS.length] ?? null,
        order: i + 1,
        fields: {
          title: text(l),
          body: text(["one", "", "two", "", "three", "", "four"].join("\n")),
        },
      })
    ),
    ...GOALS.map((g, i) =>
      entity("learningGoal", g, { parent: LESSONS[i] ?? null, order: i + 1 })
    ),
  ],
  relations: [{ kind: "learningGoalDependency", from: "g2", to: "g1" }],
});

type Op =
  | { readonly op: "title"; readonly target: number; readonly value: string }
  | {
      readonly op: "line";
      readonly target: number;
      readonly line: number;
      readonly value: string;
    }
  | {
      readonly op: "move";
      readonly target: number;
      readonly to: number;
      readonly order: number;
    }
  | { readonly op: "archive"; readonly target: number }
  | { readonly op: "insert"; readonly to: number; readonly order: number }
  | { readonly op: "relate"; readonly from: number; readonly to: number }
  | { readonly op: "unrelate"; readonly from: number; readonly to: number };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    op: fc.constant("title" as const),
    target: fc.nat(9),
    value: fc.constantFrom("X", "Y", "Z"),
  }),
  fc.record({
    op: fc.constant("line" as const),
    target: fc.nat(9),
    line: fc.constantFrom(0, 2, 4, 6),
    value: fc.constantFrom("P", "Q"),
  }),
  fc.record({
    op: fc.constant("move" as const),
    target: fc.nat(9),
    to: fc.nat(2),
    order: fc.nat(9),
  }),
  fc.record({ op: fc.constant("archive" as const), target: fc.nat(9) }),
  fc.record({
    op: fc.constant("insert" as const),
    to: fc.nat(2),
    order: fc.nat(9),
  }),
  fc.record({
    op: fc.constant("relate" as const),
    from: fc.nat(2),
    to: fc.nat(2),
  }),
  fc.record({
    op: fc.constant("unrelate" as const),
    from: fc.nat(2),
    to: fc.nat(2),
  })
);

const apply = (side: string, start: TreeSnapshot, ops: ReadonlyArray<Op>) => {
  let entities = [...start.entities];
  let relations = [...start.relations];
  const at = (n: number) => entities[n % entities.length];
  const replace = (target: TreeEntity, next: TreeEntity) => {
    entities = entities.map((e) => (e === target ? next : e));
  };
  ops.forEach((op, n) => {
    switch (op.op) {
      case "title": {
        const target = at(op.target);
        if (target) {
          replace(target, {
            ...target,
            fields: { ...target.fields, title: text(`${side}${op.value}`) },
          });
        }
        return;
      }
      case "line": {
        const target = at(op.target);
        const body = target?.fields.body;
        if (target && body !== undefined) {
          const parsed: unknown = JSON.parse(body);
          const lines = String(parsed).split("\n");
          lines[op.line] = `${side}${op.value}`;
          replace(target, {
            ...target,
            fields: { ...target.fields, body: text(lines.join("\n")) },
          });
        }
        return;
      }
      case "move": {
        const target = at(op.target);
        if (target && target.kind === "lesson") {
          replace(target, {
            ...target,
            parent: SECTIONS[op.to] ?? null,
            order: op.order + 0.5,
          });
        }
        return;
      }
      case "archive": {
        const target = at(op.target);
        if (target) replace(target, { ...target, live: false });
        return;
      }
      case "insert":
        entities.push(
          entity("lesson", `${side}-new-${n}`, {
            parent: SECTIONS[op.to] ?? null,
            order: op.order + 0.25,
          })
        );
        return;
      case "relate":
      case "unrelate": {
        const from = GOALS[op.from] ?? "g1";
        const to = GOALS[op.to] ?? "g1";
        relations = relations.filter((r) => !(r.from === from && r.to === to));
        if (op.op === "relate" && from !== to) {
          relations.push({ kind: "learningGoalDependency", from, to });
        }
        return;
      }
    }
  });
  return { entities, relations };
};

const normal = (t: TreeSnapshot) => {
  const live = liveByKey(t);
  return {
    entities: Object.fromEntries(
      [...live].map(([key, e]) => [
        key,
        { parent: e.parent, order: e.order, fields: e.fields },
      ])
    ),
    relations: [...liveRelations(t.relations, live).keys()].sort(),
  };
};

const opsArb = fc.array(opArb, { maxLength: 6 });

const acyclic = (...trees: TreeSnapshot[]) =>
  trees.every((t) => findLoop(t) === null);

describe("mergeTrees: properties", () => {
  it("returns the other side when one side is unchanged", () => {
    fc.assert(
      fc.property(opsArb, (ops) => {
        const base = baseTree();
        const changed = apply("x", base, ops);
        fc.pre(acyclic(changed));
        const theirsChanged = mergeTrees(base, base, changed);
        const oursChanged = mergeTrees(base, changed, base);
        expect(theirsChanged.conflicts).toEqual([]);
        expect(oursChanged.conflicts).toEqual([]);
        expect(normal(theirsChanged.merged)).toEqual(normal(changed));
        expect(normal(oursChanged.merged)).toEqual(normal(changed));
      })
    );
  });

  it("accounts for every entity of either side", () => {
    fc.assert(
      fc.property(opsArb, opsArb, (oursOps, theirsOps) => {
        const base = baseTree();
        const ours = apply("o", base, oursOps);
        const theirs = apply("t", base, theirsOps);
        const result = mergeTrees(base, ours, theirs);
        const merged = liveByKey(result.merged);
        const was = liveByKey(base);
        const o = liveByKey(ours);
        const t = liveByKey(theirs);
        const inConflict = new Set(
          result.conflicts.map((c) => entityKey(c.kind, c.lineageId))
        );
        for (const key of new Set([...o.keys(), ...t.keys()])) {
          const archivedByOne = was.has(key) && (!o.has(key) || !t.has(key));
          expect(
            merged.has(key) || inConflict.has(key) || archivedByOne,
            key
          ).toBe(true);
        }
      })
    );
  });

  it("is symmetric when clean, up to order-key ties", () => {
    fc.assert(
      fc.property(opsArb, opsArb, (oursOps, theirsOps) => {
        const base = baseTree();
        const ours = apply("o", base, oursOps);
        const theirs = apply("t", base, theirsOps);
        const forward = mergeTrees(base, ours, theirs);
        fc.pre(forward.conflicts.length === 0);
        const backward = mergeTrees(base, theirs, ours);
        expect(backward.conflicts).toEqual([]);
        expect(normal(backward.merged)).toEqual(normal(forward.merged));
      })
    );
  });
});

describe("mergeTrees: order-key ties", () => {
  it("reports two siblings each side placed at the same order key", () => {
    const base = tree([...sections, lesson("l1", { order: 1 })]);
    const ours = tree([...base.entities, lesson("ours", { order: 2 })]);
    const theirs = tree([...base.entities, lesson("theirs", { order: 2 })]);
    expect(mergeTrees(base, ours, theirs).conflicts).toMatchObject([
      { lineageId: "theirs", field: "position" },
    ]);
  });
});
