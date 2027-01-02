import { describe, expect, it } from "vitest";
import type {
  TreeEntity,
  TreeRelation,
  TreeSnapshot,
} from "@cvm/core/services/tree-diff";
import { changeOutline } from "./change-outline";

const section = (
  lineageId: string,
  title: string,
  order: number,
  extra: Partial<TreeEntity> = {}
): TreeEntity => ({
  kind: "section",
  lineageId,
  id: `${lineageId}-row`,
  label: title,
  parent: null,
  order,
  live: true,
  fields: { title: JSON.stringify(title), description: '""' },
  ...extra,
});

const lesson = (
  lineageId: string,
  parent: string,
  title: string,
  order: number,
  fields: Record<string, string> = {},
  extra: Partial<TreeEntity> = {}
): TreeEntity => ({
  kind: "lesson",
  lineageId,
  id: `${lineageId}-row`,
  label: title,
  parent,
  order,
  live: true,
  fields: {
    title: JSON.stringify(title),
    description: '""',
    priority: "2",
    ...fields,
  },
  ...extra,
});

const goal = (
  lineageId: string,
  parent: string | null,
  title: string,
  order: number,
  fields: Record<string, string> = {},
  extra: Partial<TreeEntity> = {}
): TreeEntity => ({
  kind: "learningGoal",
  lineageId,
  id: `${lineageId}-row`,
  label: title,
  parent,
  order,
  live: true,
  fields: {
    title: JSON.stringify(title),
    description: '""',
    priority: "2",
    ...fields,
  },
  ...extra,
});

const needs = (dependent: string, prerequisite: string): TreeRelation => ({
  kind: "learningGoalDependency",
  from: dependent,
  to: prerequisite,
});

const tree = (
  entities: TreeEntity[],
  relations: TreeRelation[] = []
): TreeSnapshot => ({ entities, relations });

const base = [
  section("s1", "Basics", 1),
  lesson("l1", "s1", "Welcome", 1),
  lesson("l2", "s1", "Setup", 2),
  goal("g1", "l1", "Read a type", 1),
  goal("g2", "l2", "Install the tools", 1),
];

const lessonOf = (outline: ReturnType<typeof changeOutline>, id: string) =>
  outline.sections.flatMap((s) => s.lessons).find((l) => l.lineageId === id);

const goalOf = (outline: ReturnType<typeof changeOutline>, id: string) =>
  outline.sections
    .flatMap((s) => s.lessons.flatMap((l) => l.goals))
    .find((g) => g.lineageId === id);

describe("changeOutline", () => {
  it("marks a new Lesson and its new Learning Goal A", () => {
    const outline = changeOutline(
      tree(base),
      tree([
        ...base,
        lesson("l3", "s1", "Generics", 3),
        goal("g3", "l3", "Write a generic", 1),
      ])
    );
    expect(lessonOf(outline, "l3")?.letter).toBe("A");
    expect(goalOf(outline, "g3")?.letter).toBe("A");
  });

  it("marks an archived Lesson and an archived Learning Goal D", () => {
    const outline = changeOutline(
      tree(base),
      tree([
        section("s1", "Basics", 1),
        lesson("l1", "s1", "Welcome", 1),
        lesson("l2", "s1", "Setup", 2, {}, { live: false }),
        goal("g1", "l1", "Read a type", 1, {}, { live: false }),
        goal("g2", "l2", "Install the tools", 1, {}, { live: false }),
      ])
    );
    expect(lessonOf(outline, "l2")?.letter).toBe("D");
    expect(goalOf(outline, "g1")?.letter).toBe("D");
  });

  it("marks a retitled Learning Goal R, and shows the old and new title", () => {
    const outline = changeOutline(
      tree(base),
      tree([
        ...base.filter((e) => e.lineageId !== "g1"),
        goal("g1", "l1", "Read any type", 1),
      ])
    );
    expect(goalOf(outline, "g1")).toMatchObject({
      letter: "R",
      fields: [
        { name: "title", before: "Read a type", after: "Read any type" },
      ],
    });
  });

  it("marks a Learning Goal moved to another Lesson R, naming where it came from", () => {
    const outline = changeOutline(
      tree(base),
      tree([
        ...base.filter((e) => e.lineageId !== "g1"),
        goal("g1", "l2", "Read a type", 2),
      ])
    );
    expect(goalOf(outline, "g1")).toMatchObject({
      letter: "R",
      move: { from: "Basics › Welcome", to: "Basics › Setup" },
    });
    expect(lessonOf(outline, "l2")?.goals.map((g) => g.lineageId)).toContain(
      "g1"
    );
  });

  it("marks a Lesson moved to another Section R", () => {
    const outline = changeOutline(
      tree(base),
      tree([
        section("s1", "Basics", 1),
        section("s2", "Tools", 2),
        lesson("l1", "s1", "Welcome", 1),
        lesson("l2", "s2", "Setup", 1),
        goal("g1", "l1", "Read a type", 1),
        goal("g2", "l2", "Install the tools", 1),
      ])
    );
    expect(lessonOf(outline, "l2")).toMatchObject({
      letter: "R",
      move: { from: "Basics", to: "Tools" },
    });
    expect(outline.sections.find((s) => s.lineageId === "s2")?.letter).toBe(
      "A"
    );
  });

  it("marks a Learning Goal M when only its description or priority changed, with each old → new", () => {
    const outline = changeOutline(
      tree(base),
      tree([
        ...base.filter((e) => e.lineageId !== "g2"),
        goal("g2", "l2", "Install the tools", 1, {
          description: '"With pnpm."',
          priority: "1",
        }),
      ])
    );
    expect(goalOf(outline, "g2")).toMatchObject({
      letter: "M",
      fields: [
        { name: "description", before: "", after: "With pnpm." },
        { name: "priority", before: "P2", after: "P1" },
      ],
    });
  });

  it("puts R above M: a Lesson retitled and redescribed is R, with both fields in its detail", () => {
    const outline = changeOutline(
      tree(base),
      tree([
        ...base.filter((e) => e.lineageId !== "l1"),
        lesson("l1", "s1", "Hello", 1, { description: '"Start here."' }),
      ])
    );
    const l1 = lessonOf(outline, "l1");
    expect(l1?.letter).toBe("R");
    expect(l1?.fields.map((f) => f.name)).toEqual(["title", "description"]);
  });

  it("puts D above R: a Learning Goal retitled and archived in one merge is D", () => {
    const outline = changeOutline(
      tree(base),
      tree([
        ...base.filter((e) => e.lineageId !== "g1"),
        goal("g1", "l1", "Read any type", 1, {}, { live: false }),
      ])
    );
    expect(goalOf(outline, "g1")?.letter).toBe("D");
  });

  it("marks a new Learning Goal A and leaves its untouched Lesson without a letter", () => {
    const outline = changeOutline(
      tree(base),
      tree([...base, goal("g3", "l1", "Narrow a union", 2)])
    );
    expect(goalOf(outline, "g3")?.letter).toBe("A");
    expect(lessonOf(outline, "l1")?.letter).toBeNull();
  });

  it("shows a goal whose Dependencies changed, naming both goals in each one's Needs and Needed by", () => {
    const outline = changeOutline(tree(base), tree(base, [needs("g2", "g1")]));
    const g2 = goalOf(outline, "g2");
    expect(g2?.letter).toBeNull();
    expect(g2?.needs).toEqual([
      { letter: "A", title: "Read a type", path: "Basics › Welcome" },
    ]);
    expect(goalOf(outline, "g1")?.neededBy).toEqual([
      { letter: "A", title: "Install the tools", path: "Basics › Setup" },
    ]);
    expect(lessonOf(outline, "l2")?.goals.map((g) => g.lineageId)).toEqual([
      "g2",
    ]);
  });

  it("marks a removed Dependency D in both goals' drill-down", () => {
    const outline = changeOutline(tree(base, [needs("g2", "g1")]), tree(base));
    expect(goalOf(outline, "g2")?.needs).toMatchObject([
      { letter: "D", title: "Read a type" },
    ]);
    expect(goalOf(outline, "g1")?.neededBy).toMatchObject([
      { letter: "D", title: "Install the tools" },
    ]);
  });

  it("leaves an unchanged Dependency unmarked", () => {
    const outline = changeOutline(
      tree(base, [needs("g2", "g1")]),
      tree(
        [
          ...base.filter((e) => e.lineageId !== "g2"),
          goal("g2", "l2", "Install the tools", 1, { priority: "1" }),
        ],
        [needs("g2", "g1")]
      )
    );
    expect(goalOf(outline, "g2")?.needs).toMatchObject([
      { letter: null, title: "Read a type" },
    ]);
  });

  it("keeps an untouched Lesson as context, with no letter and no changed goals", () => {
    const outline = changeOutline(
      tree(base),
      tree([...base, goal("g3", "l1", "Narrow a union", 2)])
    );
    expect(lessonOf(outline, "l2")).toMatchObject({
      letter: null,
      touched: false,
      goals: [],
      unchangedGoals: 1,
    });
    expect(lessonOf(outline, "l1")).toMatchObject({
      touched: true,
      unchangedGoals: 1,
    });
  });

  it("counts each row once, under its one letter", () => {
    const outline = changeOutline(
      tree(base, [needs("g2", "g1")]),
      tree([
        section("s1", "Basics", 1),
        lesson("l1", "s1", "Hello", 1, { description: '"Start here."' }),
        lesson("l2", "s1", "Setup", 2),
        lesson("l3", "s1", "Generics", 3),
        goal("g1", "l1", "Read a type", 1, {}, { live: false }),
        goal("g2", "l2", "Install the tools", 1, { priority: "1" }),
        goal("g3", "l3", "Write a generic", 1),
      ])
    );
    expect(outline.counts.lessons).toEqual({
      A: 1,
      M: 0,
      D: 0,
      R: 1,
      total: 3,
    });
    expect(outline.counts.goals).toEqual({ A: 1, M: 1, D: 1, R: 0, total: 2 });
  });

  it("marks a Lesson reordered within its Section R, with its old and new place", () => {
    const outline = changeOutline(
      tree(base),
      tree([
        section("s1", "Basics", 1),
        lesson("l1", "s1", "Welcome", 2),
        lesson("l2", "s1", "Setup", 1),
        goal("g1", "l1", "Read a type", 1),
        goal("g2", "l2", "Install the tools", 1),
      ])
    );
    const moved = outline.sections[0]?.lessons.filter((l) => l.letter !== null);
    expect(moved).toHaveLength(1);
    expect(moved?.[0]?.letter).toBe("R");
    expect(moved?.[0]?.move?.from).toMatch(/ in Basics$/);
    expect(moved?.[0]?.move?.to).toMatch(/ in Basics$/);
  });

  it("leaves a Learning Goal in no Lesson out of the tree and the counts", () => {
    const outline = changeOutline(
      tree(base),
      tree([...base, goal("g9", null, "Loose goal", 1)])
    );
    expect(goalOf(outline, "g9")).toBeUndefined();
    expect(outline.counts.goals).toMatchObject({ A: 0, total: 2 });
  });
});
