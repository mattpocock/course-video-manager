import type { LearningGoalDependency, PlanningState } from "./lib/types";

/**
 * What the Planning Flags are computed from: a Draft's planning state.
 * `sections` are in Course order; a Lesson's place in its Section is its
 * `order`. A Lesson's `dependencies` are its stored Lesson Dependencies.
 */
export interface PlanningFlagsInput {
  sections: readonly { id: string }[];
  lessons: readonly {
    id: string;
    sectionId: string;
    order: number;
    dependencies: readonly string[];
  }[];
  goals: readonly { id: string; lessonId: string | null }[];
  dependencies: readonly LearningGoalDependency[];
}

/**
 * The Planning Flags' input from a Planning Diagram's state, whose Sections
 * and Lessons are in Course order: a Lesson's order is its place among its
 * Section's Lessons, and a Lesson with no `dependencies` stores none.
 */
export function planningFlagsInputOf(state: PlanningState): PlanningFlagsInput {
  const placed = new Map<string, number>();
  return {
    sections: state.sections.map((s) => ({ id: s.id })),
    lessons: state.lessons.map((l) => {
      const order = placed.get(l.sectionId) ?? 0;
      placed.set(l.sectionId, order + 1);
      return {
        id: l.id,
        sectionId: l.sectionId,
        order,
        dependencies: l.dependencies ?? [],
      };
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
  | {
      kind: "lesson-dependency-mismatch";
      lessonId: string;
      missing: string[];
      extra: string[];
    }
  | { kind: "goal-in-two-lessons"; goalId: string; lessonIds: string[] }
  | { kind: "overlapping-lessons"; lessonIds: string[] }
  | { kind: "goal-in-other-lesson"; goalId: string; lessonId: string }
  | { kind: "goal-outside-own-lesson"; goalId: string; lessonId: string };

export type PlanningFlagKind = PlanningFlag["kind"];

export const AMBIGUITY_KINDS = [
  "goal-in-two-lessons",
  "overlapping-lessons",
  "goal-in-other-lesson",
  "goal-outside-own-lesson",
] as const satisfies readonly PlanningFlagKind[];

/** An Ambiguity Flag: a Planning Flag raised by where the boxes sit. */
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

/**
 * The Lesson Dependencies a Draft's goals imply, for every Lesson in Course
 * order: Lesson A depends on Lesson B when a goal in A has a prerequisite in
 * B, and A isn't B. Goals with no Lesson imply nothing.
 */
export function computeImpliedLessonDependencies(
  input: PlanningFlagsInput
): Map<string, string[]> {
  const { lessons, lessonRank } = lessonsInCourseOrder(input);
  const lessonOf = new Map(input.goals.map((g) => [g.id, g.lessonId]));
  const implied = new Map(lessons.map((l) => [l.id, new Set<string>()]));
  for (const { dependentId, prerequisiteId } of input.dependencies) {
    const a = lessonOf.get(dependentId);
    const b = lessonOf.get(prerequisiteId);
    if (!a || !b || a === b || !lessonRank.has(b)) continue;
    implied.get(a)?.add(b);
  }
  return new Map(
    [...implied].map(([id, deps]) => [
      id,
      [...deps].toSorted(courseOrder(lessonRank)),
    ])
  );
}

const inside = (p: Point, r: Rectangle) =>
  p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;

const overlap = (a: Rectangle, b: Rectangle) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const KIND_ORDER: readonly PlanningFlagKind[] = [
  "lesson-order",
  "section-order",
  "lesson-dependency-mismatch",
  "goal-in-two-lessons",
  "overlapping-lessons",
  "goal-in-other-lesson",
  "goal-outside-own-lesson",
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
  const flags = [...orderFlags(input), ...mismatchFlags(input)];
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
      dependencies: [],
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

/** One Lesson's change in a Lesson Dependency sync. */
export interface LessonDependencyChange {
  lessonId: string;
  /** Its Implied Lesson Dependencies: what the sync stores. */
  dependencies: string[];
  added: string[];
  removed: string[];
}

/**
 * What syncing a Draft's Lesson Dependencies would change: each Lesson with
 * a Lesson Dependency Mismatch, in Course order, gets its implied ones. A
 * Lesson that holds no goal never has a mismatch, so it is left alone. While
 * one of a Lesson's goals depends on a goal with no Lesson, its implied
 * Lesson Dependencies are incomplete, so the sync only adds to its stored
 * ones and removes none.
 */
export function planLessonDependencySync(
  input: PlanningFlagsInput
): LessonDependencyChange[] {
  const implied = computeImpliedLessonDependencies(input);
  const incomplete = lessonsDependingOnLessonlessGoals(input);
  const stored = new Map(input.lessons.map((l) => [l.id, l.dependencies]));
  return mismatchFlags(input).flatMap((flag): LessonDependencyChange[] => {
    if (flag.kind !== "lesson-dependency-mismatch") return [];
    if (!incomplete.has(flag.lessonId)) {
      return [
        {
          lessonId: flag.lessonId,
          dependencies: implied.get(flag.lessonId) ?? [],
          added: flag.missing,
          removed: flag.extra,
        },
      ];
    }
    if (flag.missing.length === 0) return [];
    return [
      {
        lessonId: flag.lessonId,
        dependencies: [...(stored.get(flag.lessonId) ?? []), ...flag.missing],
        added: flag.missing,
        removed: [],
      },
    ];
  });
}

function lessonsDependingOnLessonlessGoals(
  input: PlanningFlagsInput
): Set<string> {
  const lessonOf = new Map(input.goals.map((g) => [g.id, g.lessonId]));
  const incomplete = new Set<string>();
  for (const { dependentId, prerequisiteId } of input.dependencies) {
    const lessonId = lessonOf.get(dependentId);
    if (lessonId && lessonOf.get(prerequisiteId) === null)
      incomplete.add(lessonId);
  }
  return incomplete;
}

function mismatchFlags(input: PlanningFlagsInput): PlanningFlag[] {
  const { lessons, lessonRank } = lessonsInCourseOrder(input);
  const byLesson = courseOrder(lessonRank);
  const implied = computeImpliedLessonDependencies(input);
  const holding = new Set(input.goals.map((g) => g.lessonId));
  return lessons.flatMap((lesson): PlanningFlag[] => {
    if (!holding.has(lesson.id)) return [];
    const want = new Set(implied.get(lesson.id));
    const have = new Set(lesson.dependencies);
    const missing = [...want].filter((id) => !have.has(id)).toSorted(byLesson);
    const extra = [...have].filter((id) => !want.has(id)).toSorted(byLesson);
    if (missing.length === 0 && extra.length === 0) return [];
    return [
      {
        kind: "lesson-dependency-mismatch",
        lessonId: lesson.id,
        missing,
        extra,
      },
    ];
  });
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
  const boxOf = new Map(boxes.map((b) => [b.lessonId, b.box]));
  const flags: PlanningFlag[] = [];

  for (const { goalId, center } of geometry.goals) {
    if (!lessonOf.has(goalId)) continue;
    const own = lessonOf.get(goalId) ?? null;
    const containing = boxes
      .filter((b) => inside(center, b.box))
      .map((b) => b.lessonId);
    if (containing.length >= 2) {
      flags.push({
        kind: "goal-in-two-lessons",
        goalId,
        lessonIds: containing,
      });
    } else if (containing[0] !== undefined && containing[0] !== own) {
      flags.push({
        kind: "goal-in-other-lesson",
        goalId,
        lessonId: containing[0],
      });
    }
    const ownBox = own === null ? undefined : boxOf.get(own);
    if (own !== null && ownBox && !inside(center, ownBox)) {
      flags.push({ kind: "goal-outside-own-lesson", goalId, lessonId: own });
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
    case "lesson-dependency-mismatch":
      return { goals: [], lessons: [flag.lessonId] };
    case "overlapping-lessons":
      return { goals: [], lessons: flag.lessonIds };
    case "goal-in-two-lessons":
      return { goals: [flag.goalId], lessons: flag.lessonIds };
    case "goal-in-other-lesson":
    case "goal-outside-own-lesson":
      return { goals: [flag.goalId], lessons: [flag.lessonId] };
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
