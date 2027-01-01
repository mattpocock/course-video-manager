import { findPrerequisitePath } from "./lib/cycle";
import type {
  DeletedGoalRecord,
  LearningGoalDependency,
  PlanningGoal,
  PlanningLesson,
  PlanningRestoreResult,
  PlanningSection,
  PlanningSeed,
  PlanningSnapshot,
  PlanningState,
  PlanningWriteResult,
} from "./lib/types";

export type {
  DeletedGoalRecord,
  LearningGoalDependency,
  PlanningRestoreResult,
  PlanningSnapshot,
  PlanningGoal,
  PlanningLesson,
  PlanningSection,
  PlanningSeed,
  PlanningState,
  PlanningWriteRefusal,
  PlanningWriteResult,
} from "./lib/types";

/**
 * Where a Planning Diagram reads and writes a Course's Learning Goals, its
 * Sections and Lessons, and the Learning Goal Dependencies between goals. Every edit the
 * canvas makes goes through it, so its rules hold for all of them: above
 * all, it never stores a dependency that would close a loop.
 *
 * Writes answer synchronously, so the canvas can refuse an arrow in the same
 * gesture. A real adapter keeps that shape by holding the Course's graph in
 * memory and persisting behind it.
 */
export interface PlanningStore {
  getState(): PlanningState;
  /** Called after every change, from any writer. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  /**
   * A new goal at the end of the Course, in no Lesson (so in no Section),
   * with no description, at priority 2 unless given one.
   */
  addGoal(goal: { title: string; priority?: number }): {
    ok: true;
    goal: PlanningGoal;
  };
  renameGoal(goalId: string, title: string): PlanningWriteResult;
  setGoalPriority(goalId: string, priority: number): PlanningWriteResult;
  /** An empty description clears it. */
  setGoalDescription(goalId: string, description: string): PlanningWriteResult;
  /** Deletes the goal and every dependency that names it. */
  deleteGoal(goalId: string): PlanningWriteResult;
  /**
   * Brings a deleted goal back under its own id, as it was when deleted, with
   * every dependency it had then whose other goal still exists. A dependency
   * that would now close a loop is refused, and its loop named in
   * `refusedLoops`. `fallback` is what to recreate the goal from when the
   * store has no record of it. A goal that already exists is left alone.
   */
  restoreGoal(fallback: PlanningGoal): PlanningRestoreResult;
  /** Refused when it would close a loop. Adding one that exists is a no-op. */
  addDependency(dependency: LearningGoalDependency): PlanningWriteResult;
  /** Removing one that doesn't exist is a no-op. */
  removeDependency(dependency: LearningGoalDependency): PlanningWriteResult;
  /**
   * A new Section next to `adjacentSectionId` (before or after it), or at the
   * end when none is given.
   */
  addSection(
    section: NewSection
  ):
    | { ok: true; section: PlanningSection }
    | Exclude<PlanningWriteResult, { ok: true }>;
  /** Swaps the Section with its neighbour. At either end, a no-op. */
  moveSection(sectionId: string, direction: "up" | "down"): PlanningWriteResult;
  renameSection(sectionId: string, title: string): PlanningWriteResult;
  /** A new Lesson at the end of its Section, holding no goals. */
  addLesson(
    lesson: NewLesson
  ):
    | { ok: true; lesson: PlanningLesson }
    | Exclude<PlanningWriteResult, { ok: true }>;
  renameLesson(lessonId: string, title: string): PlanningWriteResult;
  /**
   * Swaps the Lesson with its neighbour in its Section. At either end, a
   * no-op.
   */
  moveLesson(lessonId: string, direction: "up" | "down"): PlanningWriteResult;
  /**
   * Puts a Section's Lessons in the order given, which must name exactly its
   * Lessons. The order it already has, a no-op.
   */
  reorderLessons(
    sectionId: string,
    lessonIds: readonly string[]
  ): PlanningWriteResult;
  /**
   * Moves the Lesson into another Section, and its goals with it: before
   * `beforeLessonId` there, or at its end when none is given or that Lesson
   * is not in the Section (as the database does). Its own Section, a no-op.
   */
  moveLessonToSection(
    lessonId: string,
    sectionId: string,
    beforeLessonId?: string | null
  ): PlanningWriteResult;
  /**
   * Deletes the Lesson and frees its goals: each stays, in no Lesson and so
   * in no Section.
   */
  deleteLesson(lessonId: string): PlanningWriteResult;
  setLessonPriority(
    lessonId: string,
    priority: LessonPriority
  ): PlanningWriteResult;
  /**
   * The id a Lesson added here is saved under, once the database has
   * answered with it; until then, and for every other Lesson, `lessonId`.
   */
  savedLessonId(lessonId: string): string;
  /**
   * Puts a goal in a Lesson, so in that Lesson's Section, or in none with
   * `null`. Setting the Lesson it already has changes nothing.
   */
  setGoalLesson(goalId: string, lessonId: string | null): PlanningWriteResult;
  /**
   * Two goals trade places: each takes the other's Lesson (so its Section)
   * and its place in the order, and every dependency of or on one becomes
   * one of or on the other, so one between them flips. Relabelling the
   * graph can't close a loop.
   */
  swapGoals(goalId: string, otherGoalId: string): PlanningWriteResult;
}

/** The priorities a Lesson can have, as in the database. */
export type LessonPriority = 1 | 2 | 3;

export const isLessonPriority = (value: number): value is LessonPriority =>
  value === 1 || value === 2 || value === 3;

/** A Lesson to add at the end of its Section. */
export interface NewLesson {
  sectionId: string;
  title: string;
}

/** Where a new Section goes: next to another, or at the end. */
export interface NewSection {
  title: string;
  adjacentSectionId?: string;
  position?: "before" | "after";
}

/**
 * A PlanningStore held wholly in memory, which can also hand over everything
 * it holds and take a fresh copy over: the database store adopts each read of
 * the database through it.
 */
export interface InMemoryPlanningStore extends PlanningStore {
  snapshot(): PlanningSnapshot;
  /** Replaces everything with `snapshot`, as-is, and tells subscribers. */
  adopt(snapshot: PlanningSnapshot): void;
}

/** A Learning Goal's or Lesson's priority when none is given, as in the database. */
export const DEFAULT_PRIORITY = 2;

const sameDependency = (a: LearningGoalDependency, b: LearningGoalDependency) =>
  a.prerequisiteId === b.prerequisiteId && a.dependentId === b.dependentId;

/**
 * The PlanningStore's rules over a graph held in memory, starting from
 * `seed`. Seed dependencies that would close a loop, or name a goal the seed
 * lacks, are dropped. `newId` names each new goal or Section.
 *
 * It persists nothing. The database store builds on it for the page, and
 * tests use it alone wherever a PlanningStore is needed.
 */
export function createInMemoryPlanningStore(
  seed: PlanningSeed,
  options: { newId: () => string }
): InMemoryPlanningStore {
  const goalIds = new Set(seed.goals.map((goal) => goal.id));
  let state: PlanningState = {
    sections: seed.sections,
    lessons: seed.lessons,
    goals: seed.goals,
    dependencies: [],
  };
  for (const dependency of seed.dependencies) {
    if (!goalIds.has(dependency.prerequisiteId)) continue;
    if (!goalIds.has(dependency.dependentId)) continue;
    if (closesLoop(state.dependencies, dependency)) continue;
    if (state.dependencies.some((d) => sameDependency(d, dependency))) continue;
    state = { ...state, dependencies: [...state.dependencies, dependency] };
  }
  let deleted = new Map<string, DeletedGoalRecord>();
  const listeners = new Set<() => void>();

  const commit = (next: PlanningState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const hasGoal = (goalId: string) => state.goals.some((g) => g.id === goalId);
  const hasSection = (sectionId: string) =>
    state.sections.some((s) => s.id === sectionId);

  return {
    getState: () => state,
    snapshot: () => ({ state, deleted: [...deleted.values()] }),
    adopt(snapshot) {
      deleted = new Map(snapshot.deleted.map((r) => [r.goal.id, r]));
      commit(snapshot.state);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    addGoal({ title, priority = DEFAULT_PRIORITY }) {
      const goal: PlanningGoal = {
        id: options.newId(),
        lessonId: null,
        sectionId: null,
        title,
        description: "",
        priority,
      };
      commit({ ...state, goals: [...state.goals, goal] });
      return { ok: true, goal };
    },
    renameGoal(goalId, title) {
      if (!hasGoal(goalId))
        return { ok: false, reason: "missing-goal", goalId };
      commit({
        ...state,
        goals: state.goals.map((g) => (g.id === goalId ? { ...g, title } : g)),
      });
      return { ok: true };
    },
    setGoalPriority(goalId, priority) {
      if (!hasGoal(goalId))
        return { ok: false, reason: "missing-goal", goalId };
      commit({
        ...state,
        goals: state.goals.map((g) =>
          g.id === goalId ? { ...g, priority } : g
        ),
      });
      return { ok: true };
    },
    setGoalDescription(goalId, description) {
      if (!hasGoal(goalId))
        return { ok: false, reason: "missing-goal", goalId };
      commit({
        ...state,
        goals: state.goals.map((g) =>
          g.id === goalId ? { ...g, description } : g
        ),
      });
      return { ok: true };
    },
    deleteGoal(goalId) {
      const goal = state.goals.find((g) => g.id === goalId);
      if (!goal) return { ok: false, reason: "missing-goal", goalId };
      const touchesGoal = (d: LearningGoalDependency) =>
        d.prerequisiteId === goalId || d.dependentId === goalId;
      deleted.set(goalId, {
        goal,
        dependencies: state.dependencies.filter(touchesGoal),
      });
      commit({
        ...state,
        goals: state.goals.filter((g) => g.id !== goalId),
        dependencies: state.dependencies.filter((d) => !touchesGoal(d)),
      });
      return { ok: true };
    },
    restoreGoal(fallback) {
      if (hasGoal(fallback.id)) return { ok: true, refusedLoops: [] };
      const record = deleted.get(fallback.id);
      const goal = record?.goal ?? fallback;
      deleted.delete(goal.id);
      let next: PlanningState = { ...state, goals: [...state.goals, goal] };
      const refusedLoops: string[][] = [];
      for (const dependency of record?.dependencies ?? []) {
        const ends = [dependency.prerequisiteId, dependency.dependentId];
        if (!ends.every((id) => next.goals.some((g) => g.id === id))) continue;
        if (next.dependencies.some((d) => sameDependency(d, dependency)))
          continue;
        const loop = closesLoop(next.dependencies, dependency);
        if (loop) {
          refusedLoops.push(loop);
          continue;
        }
        next = { ...next, dependencies: [...next.dependencies, dependency] };
      }
      commit(next);
      return { ok: true, refusedLoops };
    },
    addDependency(dependency) {
      for (const goalId of [
        dependency.prerequisiteId,
        dependency.dependentId,
      ]) {
        if (!hasGoal(goalId))
          return { ok: false, reason: "missing-goal", goalId };
      }
      if (state.dependencies.some((d) => sameDependency(d, dependency))) {
        return { ok: true };
      }
      const loop = closesLoop(state.dependencies, dependency);
      if (loop) return { ok: false, reason: "cycle", loop };
      commit({ ...state, dependencies: [...state.dependencies, dependency] });
      return { ok: true };
    },
    removeDependency(dependency) {
      if (!state.dependencies.some((d) => sameDependency(d, dependency))) {
        return { ok: true };
      }
      commit({
        ...state,
        dependencies: state.dependencies.filter(
          (d) => !sameDependency(d, dependency)
        ),
      });
      return { ok: true };
    },
    addSection({ title, adjacentSectionId, position = "after" }) {
      const section = { id: options.newId(), title };
      if (adjacentSectionId === undefined) {
        commit({ ...state, sections: [...state.sections, section] });
        return { ok: true, section };
      }
      const at = state.sections.findIndex((s) => s.id === adjacentSectionId);
      if (at === -1) {
        return {
          ok: false,
          reason: "missing-section",
          sectionId: adjacentSectionId,
        };
      }
      const sections = [...state.sections];
      sections.splice(position === "after" ? at + 1 : at, 0, section);
      commit({ ...state, sections });
      return { ok: true, section };
    },
    moveSection(sectionId, direction) {
      const at = state.sections.findIndex((s) => s.id === sectionId);
      if (at === -1) return { ok: false, reason: "missing-section", sectionId };
      const to = direction === "up" ? at - 1 : at + 1;
      const moving = state.sections[at];
      const other = state.sections[to];
      if (!moving || !other) return { ok: true };
      const sections = [...state.sections];
      sections[to] = moving;
      sections[at] = other;
      commit({ ...state, sections });
      return { ok: true };
    },
    renameSection(sectionId, title) {
      if (!hasSection(sectionId)) {
        return { ok: false, reason: "missing-section", sectionId };
      }
      commit({
        ...state,
        sections: state.sections.map((s) =>
          s.id === sectionId ? { ...s, title } : s
        ),
      });
      return { ok: true };
    },
    addLesson({ sectionId, title }) {
      if (!hasSection(sectionId)) {
        return { ok: false, reason: "missing-section", sectionId };
      }
      const lesson = { id: options.newId(), sectionId, title };
      commit({ ...state, lessons: [...state.lessons, lesson] });
      return { ok: true, lesson };
    },
    savedLessonId: (lessonId) => lessonId,
    renameLesson(lessonId, title) {
      if (!state.lessons.some((l) => l.id === lessonId)) {
        return { ok: false, reason: "missing-lesson", lessonId };
      }
      commit({
        ...state,
        lessons: state.lessons.map((l) =>
          l.id === lessonId ? { ...l, title } : l
        ),
      });
      return { ok: true };
    },
    moveLesson(lessonId, direction) {
      const moving = state.lessons.find((l) => l.id === lessonId);
      if (!moving) return { ok: false, reason: "missing-lesson", lessonId };
      const siblings = state.lessons.filter(
        (l) => l.sectionId === moving.sectionId
      );
      const at = siblings.indexOf(moving);
      const other = siblings[direction === "up" ? at - 1 : at + 1];
      if (!other) return { ok: true };
      commit({
        ...state,
        lessons: state.lessons.map((l) =>
          l === moving ? other : l === other ? moving : l
        ),
      });
      return { ok: true };
    },
    reorderLessons(sectionId, lessonIds) {
      if (!hasSection(sectionId)) {
        return { ok: false, reason: "missing-section", sectionId };
      }
      const current = state.lessons.filter((l) => l.sectionId === sectionId);
      const stray = lessonIds.find((id) => !current.some((l) => l.id === id));
      if (stray !== undefined) {
        return { ok: false, reason: "missing-lesson", lessonId: stray };
      }
      const left = current.find((l) => !lessonIds.includes(l.id));
      if (left)
        return { ok: false, reason: "missing-lesson", lessonId: left.id };
      if (current.every((l, i) => l.id === lessonIds[i])) return { ok: true };
      const reordered = lessonIds.flatMap((id) =>
        current.filter((l) => l.id === id)
      );
      let next = 0;
      commit({
        ...state,
        lessons: state.lessons.map((l) =>
          l.sectionId === sectionId ? (reordered[next++] ?? l) : l
        ),
      });
      return { ok: true };
    },
    moveLessonToSection(lessonId, sectionId, beforeLessonId = null) {
      const moving = state.lessons.find((l) => l.id === lessonId);
      if (!moving) return { ok: false, reason: "missing-lesson", lessonId };
      if (!hasSection(sectionId)) {
        return { ok: false, reason: "missing-section", sectionId };
      }
      if (moving.sectionId === sectionId) return { ok: true };
      const rest = state.lessons.filter((l) => l !== moving);
      const anchor = rest.findIndex(
        (l) => l.id === beforeLessonId && l.sectionId === sectionId
      );
      const at = anchor === -1 ? rest.length : anchor;
      commit({
        ...state,
        lessons: [
          ...rest.slice(0, at),
          { ...moving, sectionId },
          ...rest.slice(at),
        ],
        goals: state.goals.map((g) =>
          g.lessonId === lessonId ? { ...g, sectionId } : g
        ),
      });
      return { ok: true };
    },
    deleteLesson(lessonId) {
      if (!state.lessons.some((l) => l.id === lessonId)) {
        return { ok: false, reason: "missing-lesson", lessonId };
      }
      commit({
        ...state,
        lessons: state.lessons.filter((l) => l.id !== lessonId),
        goals: state.goals.map((g) =>
          g.lessonId === lessonId
            ? { ...g, lessonId: null, sectionId: null }
            : g
        ),
      });
      return { ok: true };
    },
    setLessonPriority(lessonId, priority) {
      if (!state.lessons.some((l) => l.id === lessonId)) {
        return { ok: false, reason: "missing-lesson", lessonId };
      }
      commit({
        ...state,
        lessons: state.lessons.map((l) =>
          l.id === lessonId ? { ...l, priority } : l
        ),
      });
      return { ok: true };
    },
    swapGoals(goalId, otherGoalId) {
      const one = state.goals.find((g) => g.id === goalId);
      const other = state.goals.find((g) => g.id === otherGoalId);
      if (!one) return { ok: false, reason: "missing-goal", goalId };
      if (!other) {
        return { ok: false, reason: "missing-goal", goalId: otherGoalId };
      }
      if (one === other) return { ok: true };
      const swapped = (id: string) =>
        id === goalId ? otherGoalId : id === otherGoalId ? goalId : id;
      const relabel = (d: LearningGoalDependency) => ({
        prerequisiteId: swapped(d.prerequisiteId),
        dependentId: swapped(d.dependentId),
      });
      const inPlaceOf = (goal: PlanningGoal, place: PlanningGoal) => ({
        ...goal,
        lessonId: place.lessonId,
        sectionId: place.sectionId,
      });
      deleted = new Map(
        [...deleted].map(([id, record]) => [
          id,
          { ...record, dependencies: record.dependencies.map(relabel) },
        ])
      );
      commit({
        ...state,
        goals: state.goals.map((g) =>
          g === one
            ? inPlaceOf(other, one)
            : g === other
              ? inPlaceOf(one, other)
              : g
        ),
        dependencies: state.dependencies.map(relabel),
      });
      return { ok: true };
    },
    setGoalLesson(goalId, lessonId) {
      const goal = state.goals.find((g) => g.id === goalId);
      if (!goal) return { ok: false, reason: "missing-goal", goalId };
      const lesson =
        lessonId === null ? null : state.lessons.find((l) => l.id === lessonId);
      if (lesson === undefined && lessonId !== null) {
        return { ok: false, reason: "missing-lesson", lessonId };
      }
      if (goal.lessonId === lessonId) return { ok: true };
      commit({
        ...state,
        goals: state.goals.map((g) =>
          g.id === goalId
            ? { ...g, lessonId, sectionId: lesson?.sectionId ?? null }
            : g
        ),
      });
      return { ok: true };
    },
  };
}

/** The loop `dependency` would close among `dependencies`, or null. */
export function closesLoop(
  dependencies: readonly LearningGoalDependency[],
  dependency: LearningGoalDependency
): string[] | null {
  const back = findPrerequisitePath(
    dependencies,
    dependency.dependentId,
    dependency.prerequisiteId
  );
  return back ? [dependency.prerequisiteId, ...back] : null;
}
