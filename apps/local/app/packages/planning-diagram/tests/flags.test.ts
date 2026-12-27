import { describe, expect, it } from "vitest";
import {
  computeAmbiguityFlags,
  computePlanningFlags,
  planningFlagsInputOf,
  lessonOnDrop,
  type PlanningFlagsInput,
  type PlanningGeometry,
} from "@/packages/planning-diagram/flags";

const base: PlanningFlagsInput = {
  sections: [{ id: "s1" }, { id: "s2" }],
  lessons: [
    { id: "l2", sectionId: "s1", order: 2 },
    { id: "l1", sectionId: "s1", order: 1 },
    { id: "l3", sectionId: "s2", order: 1 },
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
  dependencies: PlanningFlagsInput["dependencies"]
): PlanningFlagsInput => ({ ...base, dependencies });

const dep = (dependentId: string, prerequisiteId: string) => ({
  dependentId,
  prerequisiteId,
});

describe("computePlanningFlags: Order Violation", () => {
  it("raises nothing for a Course whose prerequisites all come first", () => {
    const input = withDeps([dep("b", "a"), dep("c", "b")]);

    expect(computePlanningFlags(input)).toEqual([]);
  });

  it("flags a goal whose prerequisite is in a later Lesson of the same Section", () => {
    const input = withDeps([dep("a", "b")]);

    expect(computePlanningFlags(input)).toEqual([
      {
        kind: "order-violation",
        goalId: "a",
        lessonId: "l1",
        sectionId: "s1",
        prerequisiteId: "b",
        prerequisiteLessonId: "l2",
        prerequisiteSectionId: "s1",
      },
    ]);
  });

  it("flags a goal whose prerequisite is in a Lesson of a later Section", () => {
    const input = withDeps([dep("b", "c")]);

    expect(computePlanningFlags(input)).toEqual([
      {
        kind: "order-violation",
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
      ...withDeps([dep("a", "b")]),
      lessons: [
        { id: "l1", sectionId: "s1", order: 1 },
        { id: "l2", sectionId: "s1", order: 1 },
      ],
    };

    expect(computePlanningFlags(input)).toEqual([]);
  });

  it("raises nothing for a prerequisite in the same Lesson", () => {
    expect(computePlanningFlags(withDeps([dep("a", "a2")]))).toEqual([]);
  });
});

describe("computePlanningFlags: goals with cross-Lesson prerequisites", () => {
  it("raises an Order Violation for each prerequisite taught later, in the same Section or a later one, and nothing else", () => {
    const input = withDeps([dep("a", "b"), dep("b", "c"), dep("c", "a")]);

    expect(computePlanningFlags(input)).toMatchObject([
      { kind: "order-violation", goalId: "a" },
      { kind: "order-violation", goalId: "b" },
    ]);
  });

  it("lists Order Violations in Course order of their goal's Lesson, whatever their ids", () => {
    const input: PlanningFlagsInput = {
      ...withDeps([dep("z", "b"), dep("b", "c")]),
      goals: [...base.goals, { id: "z", lessonId: "l1" }],
    };

    expect(computePlanningFlags(input)).toMatchObject([
      { kind: "order-violation", goalId: "z", lessonId: "l1" },
      { kind: "order-violation", goalId: "b", lessonId: "l2" },
    ]);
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

  it("raises nothing for a goal box over a Lesson box it doesn't belong to, or outside its own: containment comes from the goal's Lesson", () => {
    const geometry = placed(
      [
        { goalId: "free", center: { x: 50, y: 50 } },
        { goalId: "a", center: { x: 250, y: 50 } },
        { goalId: "c", center: { x: 900, y: 900 } },
      ],
      [
        { lessonId: "l1", box: box(0, 0) },
        { lessonId: "l2", box: box(200, 0) },
      ]
    );

    expect(computePlanningFlags(base, geometry)).toEqual([]);
  });
});

describe("computePlanningFlags: determinism", () => {
  it("gives the same flags however its inputs are ordered", () => {
    const input = withDeps([dep("a", "b"), dep("b", "c"), dep("a2", "c")]);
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
    ]);
  });
});

describe("planningFlagsInputOf", () => {
  it("reads a Lesson's order from its place in its Section", () => {
    const input = planningFlagsInputOf({
      sections: [
        { id: "s1", title: "One" },
        { id: "s2", title: "Two" },
      ],
      lessons: [
        { id: "l1", sectionId: "s1", title: "First" },
        { id: "l3", sectionId: "s2", title: "Third" },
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
        { id: "l1", sectionId: "s1", order: 0 },
        { id: "l3", sectionId: "s2", order: 0 },
        { id: "l2", sectionId: "s1", order: 1 },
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
