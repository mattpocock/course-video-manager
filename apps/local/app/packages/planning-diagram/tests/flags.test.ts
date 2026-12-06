import { describe, expect, it } from "vitest";
import {
  computeAmbiguityFlags,
  computeImpliedLessonDependencies,
  computePlanningFlags,
  planLessonDependencySync,
  planningFlagsInputOf,
  lessonOnDrop,
  type PlanningFlagsInput,
  type PlanningGeometry,
} from "@/packages/planning-diagram/flags";

const base: PlanningFlagsInput = {
  sections: [{ id: "s1" }, { id: "s2" }],
  lessons: [
    { id: "l2", sectionId: "s1", order: 2, dependencies: [] },
    { id: "l1", sectionId: "s1", order: 1, dependencies: [] },
    { id: "l3", sectionId: "s2", order: 1, dependencies: [] },
  ],
  goals: [
    { id: "a", lessonId: "l1" },
    { id: "b", lessonId: "l2" },
    { id: "c", lessonId: "l3" },
    { id: "free", lessonId: null },
    { id: "a2", lessonId: "l1" },
  ],
  dependencies: [],
};

const withDeps = (
  dependencies: PlanningFlagsInput["dependencies"],
  lessonDeps: Record<string, string[]> = {}
): PlanningFlagsInput => ({
  ...base,
  dependencies,
  lessons: base.lessons.map((l) => ({
    ...l,
    dependencies: lessonDeps[l.id] ?? [],
  })),
});

const dep = (dependentId: string, prerequisiteId: string) => ({
  dependentId,
  prerequisiteId,
});

describe("computePlanningFlags: order", () => {
  it("raises nothing for a Course whose prerequisites all come first", () => {
    const input = withDeps([dep("b", "a"), dep("c", "b")], {
      l2: ["l1"],
      l3: ["l2"],
    });

    expect(computePlanningFlags(input)).toEqual([]);
  });

  it("flags a goal whose prerequisite is in a later Lesson of the same Section", () => {
    const input = withDeps([dep("a", "b")], { l1: ["l2"] });

    expect(computePlanningFlags(input)).toEqual([
      {
        kind: "lesson-order",
        goalId: "a",
        lessonId: "l1",
        prerequisiteId: "b",
        prerequisiteLessonId: "l2",
      },
    ]);
  });

  it("flags a goal whose prerequisite is in a Lesson of a later Section", () => {
    const input = withDeps([dep("b", "c")], { l2: ["l3"] });

    expect(computePlanningFlags(input)).toEqual([
      {
        kind: "section-order",
        goalId: "b",
        lessonId: "l2",
        sectionId: "s1",
        prerequisiteId: "c",
        prerequisiteLessonId: "l3",
        prerequisiteSectionId: "s2",
      },
    ]);
  });

  it("raises nothing for a prerequisite with no Lesson", () => {
    expect(computePlanningFlags(withDeps([dep("a", "free")]))).toEqual([]);
  });

  it("raises nothing for a goal with no Lesson", () => {
    expect(computePlanningFlags(withDeps([dep("free", "c")]))).toEqual([]);
  });

  it("raises nothing for a prerequisite in a Lesson with the same order", () => {
    const input: PlanningFlagsInput = {
      ...withDeps([dep("a", "b")], { l1: ["l2"] }),
      lessons: [
        { id: "l1", sectionId: "s1", order: 1, dependencies: ["l2"] },
        { id: "l2", sectionId: "s1", order: 1, dependencies: [] },
      ],
    };

    expect(computePlanningFlags(input)).toEqual([]);
  });

  it("raises nothing for a prerequisite in the same Lesson", () => {
    expect(computePlanningFlags(withDeps([dep("a", "a2")]))).toEqual([]);
  });
});

describe("computePlanningFlags: Lesson Dependency mismatch", () => {
  it("names the missing and the extra Lesson Dependencies", () => {
    const input = withDeps([dep("c", "a"), dep("c", "b")], {
      l3: ["l2", "gone"],
      l2: ["l1"],
    });

    expect(computePlanningFlags(input)).toEqual([
      {
        kind: "lesson-dependency-mismatch",
        lessonId: "l2",
        missing: [],
        extra: ["l1"],
      },
      {
        kind: "lesson-dependency-mismatch",
        lessonId: "l3",
        missing: ["l1"],
        extra: ["gone"],
      },
    ]);
  });

  it("ignores the order the stored Lesson Dependencies are in", () => {
    const input = withDeps([dep("c", "a"), dep("c", "b")], {
      l3: ["l2", "l1"],
    });

    expect(computePlanningFlags(input)).toEqual([]);
  });

  it("leaves a Lesson that holds no goal alone, whatever it stores", () => {
    const input: PlanningFlagsInput = {
      ...withDeps([]),
      lessons: [
        ...withDeps([]).lessons,
        { id: "empty", sectionId: "s2", order: 2, dependencies: ["l1"] },
      ],
    };

    expect(computePlanningFlags(input)).toEqual([]);
  });
});

describe("planLessonDependencySync", () => {
  it("gives each mismatched Lesson its implied Lesson Dependencies, naming what's added and removed", () => {
    const input = withDeps([dep("c", "a"), dep("c", "b")], {
      l3: ["l2", "gone"],
      l2: ["l1"],
    });

    expect(planLessonDependencySync(input)).toEqual([
      { lessonId: "l2", dependencies: [], added: [], removed: ["l1"] },
      {
        lessonId: "l3",
        dependencies: ["l1", "l2"],
        added: ["l1"],
        removed: ["gone"],
      },
    ]);
  });

  it("is empty when every Lesson's stored Lesson Dependencies match", () => {
    const input = withDeps([dep("c", "a")], { l3: ["l1"] });

    expect(planLessonDependencySync(input)).toEqual([]);
  });

  it("never removes a Lesson's stored Lesson Dependencies while one of its goals depends on a Lesson-less goal", () => {
    const input = withDeps([dep("c", "free"), dep("c", "a")], {
      l3: ["l2"],
      l2: ["l1"],
    });

    expect(planLessonDependencySync(input)).toEqual([
      { lessonId: "l2", dependencies: [], added: [], removed: ["l1"] },
      {
        lessonId: "l3",
        dependencies: ["l2", "l1"],
        added: ["l1"],
        removed: [],
      },
    ]);
  });

  it("offers nothing for such a Lesson when nothing is missing", () => {
    const input = withDeps([dep("c", "free")], { l3: ["l2"] });

    expect(planLessonDependencySync(input)).toEqual([]);
  });

  it("never clears the Lesson Dependencies of a Lesson that holds no goal", () => {
    const input: PlanningFlagsInput = {
      ...withDeps([]),
      goals: [{ id: "free", lessonId: null }],
      lessons: withDeps([], { l2: ["l1"], l3: ["l2"] }).lessons,
    };

    expect(planLessonDependencySync(input)).toEqual([]);
  });
});

describe("computeImpliedLessonDependencies", () => {
  it("gives each Lesson the Lessons its goals' prerequisites are in, in Course order", () => {
    const input = withDeps([
      dep("c", "b"),
      dep("c", "a"),
      dep("c", "a2"),
      dep("a", "a2"),
      dep("b", "free"),
      dep("free", "a"),
    ]);

    expect(computeImpliedLessonDependencies(input)).toEqual(
      new Map([
        ["l1", []],
        ["l2", []],
        ["l3", ["l1", "l2"]],
      ])
    );
  });
});

const box = (x: number, y: number, w = 100, h = 100) => ({ x, y, w, h });

describe("computePlanningFlags: geometry", () => {
  const placed = (
    goals: PlanningGeometry["goals"],
    lessons: PlanningGeometry["lessons"]
  ): PlanningGeometry => ({ goals, lessons });

  it("raises nothing when every placed goal sits in its own Lesson's box", () => {
    const geometry = placed(
      [
        { goalId: "a", center: { x: 50, y: 50 } },
        { goalId: "b", center: { x: 250, y: 50 } },
        { goalId: "free", center: { x: 500, y: 500 } },
      ],
      [
        { lessonId: "l1", box: box(0, 0) },
        { lessonId: "l2", box: box(200, 0) },
      ]
    );

    expect(computePlanningFlags(base, geometry)).toEqual([]);
  });

  it("flags a goal whose centre is inside two Lesson boxes, and the overlap", () => {
    const geometry = placed(
      [{ goalId: "a", center: { x: 90, y: 50 } }],
      [
        { lessonId: "l1", box: box(0, 0) },
        { lessonId: "l2", box: box(80, 0) },
      ]
    );

    expect(computePlanningFlags(base, geometry)).toEqual([
      { kind: "goal-in-two-lessons", goalId: "a", lessonIds: ["l1", "l2"] },
      { kind: "overlapping-lessons", lessonIds: ["l1", "l2"] },
    ]);
  });

  it("doesn't count Lesson boxes that only touch as overlapping", () => {
    const geometry = placed(
      [],
      [
        { lessonId: "l1", box: box(0, 0) },
        { lessonId: "l2", box: box(100, 0) },
      ]
    );

    expect(computePlanningFlags(base, geometry)).toEqual([]);
  });

  it("puts a centre on the edge two touching boxes share in only one of them", () => {
    const geometry = placed(
      [{ goalId: "b", center: { x: 100, y: 50 } }],
      [
        { lessonId: "l1", box: box(0, 0) },
        { lessonId: "l2", box: box(100, 0) },
      ]
    );

    expect(computePlanningFlags(base, geometry)).toEqual([]);
  });

  it("flags a goal inside a Lesson box it doesn't belong to", () => {
    const geometry = placed(
      [{ goalId: "free", center: { x: 50, y: 50 } }],
      [{ lessonId: "l1", box: box(0, 0) }]
    );

    expect(computePlanningFlags(base, geometry)).toEqual([
      { kind: "goal-in-other-lesson", goalId: "free", lessonId: "l1" },
    ]);
  });

  it("flags a placed goal outside its own Lesson's placed box", () => {
    const geometry = placed(
      [
        { goalId: "a", center: { x: 500, y: 500 } },
        { goalId: "c", center: { x: 900, y: 900 } },
      ],
      [{ lessonId: "l1", box: box(0, 0) }]
    );

    expect(computePlanningFlags(base, geometry)).toEqual([
      { kind: "goal-outside-own-lesson", goalId: "a", lessonId: "l1" },
    ]);
  });

  it("flags a goal in another Lesson's box and outside its own", () => {
    const geometry = placed(
      [{ goalId: "a", center: { x: 250, y: 50 } }],
      [
        { lessonId: "l1", box: box(0, 0) },
        { lessonId: "l2", box: box(200, 0) },
      ]
    );

    expect(computePlanningFlags(base, geometry)).toEqual([
      { kind: "goal-in-other-lesson", goalId: "a", lessonId: "l2" },
      { kind: "goal-outside-own-lesson", goalId: "a", lessonId: "l1" },
    ]);
  });
});

describe("computePlanningFlags: determinism", () => {
  it("gives the same flags however its inputs are ordered", () => {
    const input = withDeps([dep("a", "b"), dep("b", "c"), dep("a2", "c")], {
      l1: ["l3"],
    });
    const geometry: PlanningGeometry = {
      goals: [
        { goalId: "a", center: { x: 90, y: 50 } },
        { goalId: "free", center: { x: 10, y: 10 } },
      ],
      lessons: [
        { lessonId: "l1", box: box(0, 0) },
        { lessonId: "l2", box: box(80, 0) },
        { lessonId: "l3", box: box(50, 50) },
      ],
    };
    const shuffled: PlanningFlagsInput = {
      ...input,
      lessons: input.lessons.toReversed(),
      goals: input.goals.toReversed(),
      dependencies: input.dependencies.toReversed(),
    };
    const shuffledGeometry: PlanningGeometry = {
      goals: geometry.goals.toReversed(),
      lessons: geometry.lessons.toReversed(),
    };

    const flags = computePlanningFlags(input, geometry);

    expect(flags.length).toBeGreaterThan(5);
    expect(computePlanningFlags(shuffled, shuffledGeometry)).toEqual(flags);
    expect(computePlanningFlags(input, geometry)).toEqual(flags);
  });
});

describe("computeAmbiguityFlags", () => {
  it("gives the geometry flags of the canvas's planning state, its Lessons in array order", () => {
    const flags = computeAmbiguityFlags(
      {
        sections: [{ id: "s1" }],
        lessons: [
          { id: "l2", sectionId: "s1" },
          { id: "l1", sectionId: "s1" },
        ],
        goals: [
          { id: "a", lessonId: "l1" },
          { id: "b", lessonId: "l2" },
        ],
      },
      {
        goals: [
          { goalId: "a", center: { x: 150, y: 50 } },
          { goalId: "b", center: { x: 500, y: 500 } },
        ],
        lessons: [
          { lessonId: "l1", box: { x: 0, y: 0, w: 200, h: 100 } },
          { lessonId: "l2", box: { x: 100, y: 0, w: 200, h: 100 } },
        ],
      }
    );

    expect(flags).toEqual([
      { kind: "goal-in-two-lessons", goalId: "a", lessonIds: ["l2", "l1"] },
      { kind: "overlapping-lessons", lessonIds: ["l2", "l1"] },
      { kind: "goal-outside-own-lesson", goalId: "b", lessonId: "l2" },
    ]);
  });
});

describe("planningFlagsInputOf", () => {
  it("reads a Lesson's order from its place in its Section, and its stored Lesson Dependencies", () => {
    const input = planningFlagsInputOf({
      sections: [
        { id: "s1", title: "One" },
        { id: "s2", title: "Two" },
      ],
      lessons: [
        { id: "l1", sectionId: "s1", title: "First" },
        { id: "l3", sectionId: "s2", title: "Third", dependencies: ["l1"] },
        { id: "l2", sectionId: "s1", title: "Second" },
      ],
      goals: [
        {
          id: "a",
          lessonId: "l1",
          sectionId: "s1",
          title: "A",
          priority: 2,
        },
      ],
      dependencies: [{ prerequisiteId: "a", dependentId: "a" }],
    });

    expect(input).toEqual({
      sections: [{ id: "s1" }, { id: "s2" }],
      lessons: [
        { id: "l1", sectionId: "s1", order: 0, dependencies: [] },
        { id: "l3", sectionId: "s2", order: 0, dependencies: ["l1"] },
        { id: "l2", sectionId: "s1", order: 1, dependencies: [] },
      ],
      goals: [{ id: "a", lessonId: "l1" }],
      dependencies: [{ prerequisiteId: "a", dependentId: "a" }],
    });
  });
});

describe("lessonOnDrop", () => {
  const lessons = [
    { lessonId: "l1", box: { x: 0, y: 0, w: 100, h: 100 } },
    { lessonId: "l2", box: { x: 80, y: 0, w: 100, h: 100 } },
    { lessonId: "l3", box: { x: 0, y: 200, w: 100, h: 100 } },
  ];

  it("is the Lesson whose box holds the goal's centre", () => {
    expect(lessonOnDrop({ x: 10, y: 250 }, lessons, null)).toBe("l3");
    expect(lessonOnDrop({ x: 10, y: 50 }, lessons, "l3")).toBe("l1");
  });

  it("is no Lesson when the centre is outside every box", () => {
    expect(lessonOnDrop({ x: 500, y: 500 }, lessons, "l1")).toBeNull();
  });

  it("counts a centre on a box's right or bottom edge as outside it", () => {
    expect(lessonOnDrop({ x: 100, y: 300 }, lessons, null)).toBeNull();
  });

  it("keeps the goal's Lesson when the centre is inside two boxes", () => {
    expect(lessonOnDrop({ x: 90, y: 50 }, lessons, "l3")).toBe("l3");
    expect(lessonOnDrop({ x: 90, y: 50 }, lessons, null)).toBeNull();
  });

  it("keeps a Lesson whose box isn't on the diagram, outside every box", () => {
    expect(lessonOnDrop({ x: 500, y: 500 }, lessons, "unplaced")).toBe(
      "unplaced"
    );
  });

  it("still moves a goal out of an unplaced Lesson into a box", () => {
    expect(lessonOnDrop({ x: 10, y: 250 }, lessons, "unplaced")).toBe("l3");
  });
});
