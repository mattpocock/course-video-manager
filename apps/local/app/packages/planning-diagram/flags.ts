import type { LearningGoalDependency, PlanningState } from "./lib/types";

/**
 * What the Planning Flags are computed from: a Draft's planning state.
 * `sections` are in Course order; a Lesson's place in its Section is its
 * `order`.
 */
export interface PlanningFlagsInput {
  sections: readonly { id: string }[];
  lessons: readonly {
    id: string;
    sectionId: string;
    order: number;
  }[];
  goals: readonly { id: string; lessonId: string | null }[];
  dependencies: readonly LearningGoalDependency[];
}

/**
 * The Planning Flags' input from a Planning Diagram's state, whose Sections
 * and Lessons are in Course order: a Lesson's order is its place among its
 * Section's Lessons.
 */
export function planningFlagsInputOf(state: PlanningState): PlanningFlagsInput {
  const placed = new Map<string, number>();
  return {
    sections: state.sections.map((s) => ({ id: s.id })),
    lessons: state.lessons.map((l) => {
      const order = placed.get(l.sectionId) ?? 0;
      placed.set(l.sectionId, order + 1);
      return { id: l.id, sectionId: l.sectionId, order };
    }),
    goals: state.goals.map((g) => ({ id: g.id, lessonId: g.lessonId })),
    dependencies: state.dependencies,
  };
}

export interface Point {
  x: number;
  y: number;
}

/** A box's top-left corner and size. A point on its right or bottom edge is outside it. */
export interface Rectangle {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where the Planning Diagram's goal boxes and Lesson boxes sit. */
export interface PlanningGeometry {
  goals: readonly { goalId: string; center: Point }[];
  lessons: readonly { lessonId: string; box: Rectangle }[];
}

/** One Planning Flag: something wrong with the plan, warned about, never blocked. */
export type PlanningFlag =
  | {
      kind: "lesson-order";
      goalId: string;
      lessonId: string;
      prerequisiteId: string;
      prerequisiteLessonId: string;
    }
  | {
      kind: "section-order";
      goalId: string;
      lessonId: string;
      sectionId: string;
      prerequisiteId: string;
      prerequisiteLessonId: string;
      prerequisiteSectionId: string;
    }
  | { kind: "goal-in-two-lessons"; goalId: string; lessonIds: string[] }
  | { kind: "overlapping-lessons"; lessonIds: string[] };

export type PlanningFlagKind = PlanningFlag["kind"];

export const AMBIGUITY_KINDS = [
  "goal-in-two-lessons",
  "overlapping-lessons",
] as const satisfies readonly PlanningFlagKind[];

/**
 * An Ambiguity Flag: a Planning Flag raised by where the boxes sit. A goal's
 * box is drawn inside its own Lesson's box, so a goal box can no longer sit
 * outside its Lesson's box, or over one it doesn't belong to, unless Lesson
 * boxes overlap: those are the two left.
 */
export type AmbiguityFlag = Extract<
  PlanningFlag,
  { kind: (typeof AMBIGUITY_KINDS)[number] }
>;

const isAmbiguityFlag = (flag: PlanningFlag): flag is AmbiguityFlag =>
  AMBIGUITY_KINDS.some((kind) => kind === flag.kind);

const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function lessonsInCourseOrder(input: PlanningFlagsInput) {
  const sectionRank = new Map(input.sections.map((s, i) => [s.id, i]));
  const lessons = input.lessons
    .filter((l) => sectionRank.has(l.sectionId))
    .toSorted(
      (a, b) =>
        (sectionRank.get(a.sectionId) ?? 0) -
          (sectionRank.get(b.sectionId) ?? 0) ||
        a.order - b.order ||
        byString(a.id, b.id)
    );
  return {
    lessons,
    sectionRank,
    lessonRank: new Map(lessons.map((l, i) => [l.id, i])),
  };
}

const courseOrder =
  (lessonRank: ReadonlyMap<string, number>) => (a: string, b: string) =>
    (lessonRank.get(a) ?? Infinity) - (lessonRank.get(b) ?? Infinity) ||
    byString(a, b);

const inside = (p: Point, r: Rectangle) =>
  p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;

const overlap = (a: Rectangle, b: Rectangle) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const KIND_ORDER: readonly PlanningFlagKind[] = [
  "lesson-order",
  "section-order",
  "goal-in-two-lessons",
  "overlapping-lessons",
];

/**
 * Every Planning Flag a Draft's planning state raises, and, given the canvas
 * geometry, every flag its boxes raise. Pure and deterministic: the same state
 * and geometry give the same flags in the same order, whatever order their
 * arrays are in.
 */
export function computePlanningFlags(
  input: PlanningFlagsInput,
  geometry?: PlanningGeometry
): PlanningFlag[] {
  const { lessonRank } = lessonsInCourseOrder(input);
  const lessonOf = new Map(input.goals.map((g) => [g.id, g.lessonId]));
  const byLesson = courseOrder(lessonRank);
  const flags = orderFlags(input);
  if (geometry) flags.push(...geometryFlags(geometry, lessonOf, lessonRank));
  return flags.toSorted((a, b) => compareFlags(a, b, byLesson));
}

/**
 * The Ambiguity Flags alone, from the Planning Diagram's own planning state:
 * its Lessons are in Course order within each Section, and the goal graph
 * raises nothing here.
 */
export function computeAmbiguityFlags(
  state: {
    sections: readonly { id: string }[];
    lessons: readonly { id: string; sectionId: string }[];
    goals: readonly { id: string; lessonId: string | null }[];
  },
  geometry: PlanningGeometry
): AmbiguityFlag[] {
  const input: PlanningFlagsInput = {
    sections: state.sections,
    lessons: state.lessons.map((lesson, order) => ({
      id: lesson.id,
      sectionId: lesson.sectionId,
      order,
    })),
    goals: state.goals,
    dependencies: [],
  };
  return computePlanningFlags(input, geometry).filter(isAmbiguityFlag);
}

function orderFlags(input: PlanningFlagsInput): PlanningFlag[] {
  const { lessons, sectionRank } = lessonsInCourseOrder(input);
  const lessonById = new Map(lessons.map((l) => [l.id, l]));
  const lessonOf = new Map(input.goals.map((g) => [g.id, g.lessonId]));
  return input.dependencies.flatMap(
    ({ dependentId, prerequisiteId }): PlanningFlag[] => {
      const lesson = lessonById.get(lessonOf.get(dependentId) ?? "");
      const prerequisiteLesson = lessonById.get(
        lessonOf.get(prerequisiteId) ?? ""
      );
      if (!lesson || !prerequisiteLesson || lesson === prerequisiteLesson) {
        return [];
      }
      const sectionDelta =
        (sectionRank.get(prerequisiteLesson.sectionId) ?? 0) -
        (sectionRank.get(lesson.sectionId) ?? 0);
      if (sectionDelta > 0) {
        return [
          {
            kind: "section-order",
            goalId: dependentId,
            lessonId: lesson.id,
            sectionId: lesson.sectionId,
            prerequisiteId,
            prerequisiteLessonId: prerequisiteLesson.id,
            prerequisiteSectionId: prerequisiteLesson.sectionId,
          },
        ];
      }
      const later = prerequisiteLesson.order > lesson.order;
      if (sectionDelta < 0 || !later) return [];
      return [
        {
          kind: "lesson-order",
          goalId: dependentId,
          lessonId: lesson.id,
          prerequisiteId,
          prerequisiteLessonId: prerequisiteLesson.id,
        },
      ];
    }
  );
}

/**
 * The Lesson a goal belongs to once its box is dropped with its centre at
 * `center`, given the Lesson boxes on the diagram and the goal's Lesson now:
 * the Lesson whose box holds the centre, or no Lesson when no box does. A
 * centre inside two boxes is ambiguous, so the goal keeps its Lesson. So does
 * a goal dropped outside every box whose own Lesson has no box on the
 * diagram: there was no box to drag it out of.
 */
export function lessonOnDrop(
  center: Point,
  lessons: PlanningGeometry["lessons"],
  current: string | null
): string | null {
  const containing = lessons.filter((l) => inside(center, l.box));
  const [only, second] = containing;
  if (second !== undefined) return current;
  if (only !== undefined) return only.lessonId;
  return lessons.some((l) => l.lessonId === current) ? null : current;
}

function geometryFlags(
  geometry: PlanningGeometry,
  lessonOf: ReadonlyMap<string, string | null>,
  lessonRank: ReadonlyMap<string, number>
): PlanningFlag[] {
  const byLesson = courseOrder(lessonRank);
  const boxes = geometry.lessons
    .filter((l) => lessonRank.has(l.lessonId))
    .toSorted((a, b) => byLesson(a.lessonId, b.lessonId));
  const flags: PlanningFlag[] = [];

  for (const { goalId, center } of geometry.goals) {
    if (!lessonOf.has(goalId)) continue;
    const containing = boxes
      .filter((b) => inside(center, b.box))
      .map((b) => b.lessonId);
    if (containing.length >= 2) {
      flags.push({
        kind: "goal-in-two-lessons",
        goalId,
        lessonIds: containing,
      });
    }
  }

  boxes.forEach((a, i) => {
    for (const b of boxes.slice(i + 1)) {
      if (overlap(a.box, b.box)) {
        flags.push({
          kind: "overlapping-lessons",
          lessonIds: [a.lessonId, b.lessonId],
        });
      }
    }
  });

  return flags;
}

function sortKey(flag: PlanningFlag): { lessons: string[]; goals: string[] } {
  switch (flag.kind) {
    case "lesson-order":
    case "section-order":
      return { goals: [flag.goalId, flag.prerequisiteId], lessons: [] };
    case "overlapping-lessons":
      return { goals: [], lessons: flag.lessonIds };
    case "goal-in-two-lessons":
      return { goals: [flag.goalId], lessons: flag.lessonIds };
  }
}

function compareFlags(
  a: PlanningFlag,
  b: PlanningFlag,
  byLesson: (a: string, b: string) => number
): number {
  const kind = KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind);
  if (kind !== 0) return kind;
  const ka = sortKey(a);
  const kb = sortKey(b);
  for (let i = 0; i < Math.max(ka.goals.length, kb.goals.length); i++) {
    const c = byString(ka.goals[i] ?? "", kb.goals[i] ?? "");
    if (c !== 0) return c;
  }
  for (let i = 0; i < Math.max(ka.lessons.length, kb.lessons.length); i++) {
    const c = byLesson(ka.lessons[i] ?? "", kb.lessons[i] ?? "");
    if (c !== 0) return c;
  }
  return 0;
}
