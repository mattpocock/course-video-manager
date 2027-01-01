import {
  createInMemoryPlanningStore,
  type LearningGoalDependency,
  type LessonPriority,
  type PlanningGoal,
  type PlanningLesson,
  type PlanningSection,
  type PlanningSeed,
  type PlanningState,
  type PlanningStore,
} from "./store";

/** One goal edit, as the database is asked to make it. */
export type GoalWrite =
  | { type: "create"; goal: PlanningGoal }
  | { type: "rename"; goalId: string; title: string }
  | { type: "set-priority"; goalId: string; priority: number }
  | { type: "set-description"; goalId: string; description: string }
  | { type: "delete"; goalId: string }
  | { type: "restore"; goal: PlanningGoal }
  | { type: "set-lesson"; goalId: string; lessonId: string | null }
  | { type: "swap"; goalId: string; otherGoalId: string };

/**
 * Made, or refused with the message to show (the goal changed elsewhere). A
 * restore names each of the goal's dependencies the database dropped because
 * it would now close a loop.
 */
export type GoalWriteAnswer =
  | { ok: true; refusedLoops?: readonly (readonly string[])[] }
  | { ok: false; refused: string };

/** One arrow between two goal boxes, as the database is asked to save it. */
export type DependencyWrite = {
  type: "add-dependency" | "remove-dependency";
  dependency: LearningGoalDependency;
};

/**
 * Made; refused with the message to show (a goal changed elsewhere, or the
 * Course is in a Commit); or refused because it would close `loop`.
 */
export type DependencyWriteAnswer =
  | { ok: true }
  | { ok: false; refused: string }
  | { ok: false; loop: readonly string[] };

/**
 * One Section or Lesson edit, as the database is asked to make it. A new
 * Section is named by this page's id for it until the database answers with
 * its own.
 */
export type SectionWrite =
  | {
      type: "add-section";
      section: PlanningSection;
      adjacentSectionId?: string;
      position?: "before" | "after";
    }
  | { type: "add-lesson"; lesson: PlanningLesson }
  | { type: "reorder-sections"; sectionIds: string[] }
  | { type: "rename-section"; sectionId: string; title: string }
  | { type: "rename-lesson"; lessonId: string; title: string }
  | { type: "reorder-lessons"; sectionId: string; lessonIds: string[] }
  | {
      type: "move-lesson-to-section";
      lessonId: string;
      targetSectionId: string;
      /** Before this Lesson there; absent, at the end. */
      beforeLessonId?: string;
    }
  | { type: "delete-lesson"; lessonId: string }
  | { type: "set-lesson-priority"; lessonId: string; priority: LessonPriority };

/**
 * Made (with a new Section's or Lesson's saved id), or refused with the
 * message to show.
 */
export type SectionWriteAnswer =
  | { ok: true; sectionId?: string; lessonId?: string }
  | { ok: false; refused: string };

/**
 * Where goal, Section and dependency edits are saved: routes' actions in the
 * app. Rejects when the write failed for any other reason (offline, a server
 * error).
 */
export interface GoalDatabase {
  write(write: GoalWrite): Promise<GoalWriteAnswer>;
  writeSection(write: SectionWrite): Promise<SectionWriteAnswer>;
  writeDependency(write: DependencyWrite): Promise<DependencyWriteAnswer>;
}

export interface DatabasePlanningStore extends PlanningStore {
  /**
   * Takes the database's Sections, goals and dependencies as the truth (on a
   * revalidation), unless edits are still on their way to it.
   */
  adoptDatabase(database: PlanningState): void;
  /** Resolves once every edit sent so far has been answered. */
  settled(): Promise<void>;
}

export interface DatabasePlanningStoreOptions {
  /** The database's Sections, goals and dependencies. */
  seed: PlanningSeed;
  newId: () => string;
  database: GoalDatabase;
  /** The database refused an edit; `message` says why. */
  onRefused: (message: string) => void;
  /**
   * The database refused a dependency (or dropped one on a restore) this page
   * didn't know would close `loop`.
   */
  onLoopRefused: (loop: readonly string[]) => void;
  /** An edit failed to reach the database. */
  onFailed: (error: unknown) => void;
  /** Asks for the database again, to arrive through `adoptDatabase`. */
  revalidate: () => void;
}

const sameDependency = (a: LearningGoalDependency, b: LearningGoalDependency) =>
  a.prerequisiteId === b.prerequisiteId && a.dependentId === b.dependentId;

const refusedDependencyOf = (loop: readonly string[]) =>
  `${loop[0]}→${loop[1]}`;

/**
 * The Planning Diagram's PlanningStore: Sections, goals and the Learning Goal
 * Dependencies between them all come from the database, and every edit is
 * written through to it.
 *
 * An edit answers at once, from memory (so the canvas can refuse a loop in
 * the same gesture), and is then sent to the database, one at a time in the
 * order made. A dependency is sent only when it changed the graph here. A refused or failed edit is
 * reported and the goals read again, so the canvas shows the database's
 * truth (with its drift warnings) rather than the edit. A read that lands
 * while edits are on their way is held off, and asked for again once they
 * are answered, so it can't undo an edit it predates.
 *
 * A swap of two goals is one edit, so the database makes it all or none.
 *
 * Section edits (add, move up or down, rename) and Lesson edits (add, rename,
 * move up or down, move to another Section, delete, priority, Lesson
 * Dependencies)
 * go in the same line. A Lesson moved into another Section is read back
 * once the move lands, since the database puts it at the end there when its
 * anchor has gone. A new Section or Lesson shows at once under this page's
 * id; once the database answers with its own id, every later write
 * names that one, and the database is read again. A new Lesson takes its
 * saved id here at once, so a box drawn for it keeps naming it.
 */
export function createDatabasePlanningStore(
  options: DatabasePlanningStoreOptions
): DatabasePlanningStore {
  const memory = createInMemoryPlanningStore(options.seed, {
    newId: options.newId,
  });
  const adopt = (database: PlanningState) => {
    const live = new Set(database.goals.map((g) => g.id));
    const { deleted } = memory.snapshot();
    memory.adopt({
      state: {
        ...database,
        dependencies: database.dependencies.filter(
          (d) => live.has(d.prerequisiteId) && live.has(d.dependentId)
        ),
      },
      deleted: deleted.filter((record) => !live.has(record.goal.id)),
    });
  };

  let queue = Promise.resolve();
  let sending = 0;
  let readWhileSending = false;
  const savedSectionIds = new Map<string, string>();
  const saved = (sectionId: string) =>
    savedSectionIds.get(sectionId) ?? sectionId;
  const savedLessonIds = new Map<string, string>();
  const savedLessonId = (lessonId: string) =>
    savedLessonIds.get(lessonId) ?? lessonId;
  const takeSavedLessonId = (local: string, savedId: string) => {
    savedLessonIds.set(local, savedId);
    const { state, deleted } = memory.snapshot();
    memory.adopt({
      state: {
        ...state,
        lessons: state.lessons.map((l) =>
          l.id === local ? { ...l, id: savedId } : l
        ),
        goals: state.goals.map((g) =>
          g.lessonId === local ? { ...g, lessonId: savedId } : g
        ),
      },
      deleted,
    });
  };
  const send = (
    write: () => Promise<
      | { ok: true }
      | { ok: false; refused: string }
      | { ok: false; loop: readonly string[] }
    >
  ) => {
    sending += 1;
    queue = queue
      .then(write)
      .then(
        (answer) => {
          if (answer.ok) return;
          if ("loop" in answer) options.onLoopRefused(answer.loop);
          else options.onRefused(answer.refused);
          options.revalidate();
        },
        (error: unknown) => {
          options.onFailed(error);
          options.revalidate();
        }
      )
      .finally(() => {
        sending -= 1;
        if (sending > 0 || !readWhileSending) return;
        readWhileSending = false;
        options.revalidate();
      });
  };
  const sendGoal = (write: () => GoalWrite) =>
    send(() => options.database.write(write()));
  const sendSection = (write: () => SectionWrite) =>
    send(() => options.database.writeSection(write()));
  const has = (dependency: LearningGoalDependency) =>
    memory.getState().dependencies.some((d) => sameDependency(d, dependency));
  const sendDependency = (write: DependencyWrite) =>
    send(() => options.database.writeDependency(write));
  const goal = (goalId: string) =>
    memory.getState().goals.find((g) => g.id === goalId);

  return {
    getState: () => memory.getState(),
    subscribe: (listener) => memory.subscribe(listener),
    addGoal(input) {
      const result = memory.addGoal(input);
      const created = result.goal;
      sendGoal(() => ({ type: "create", goal: created }));
      return result;
    },
    renameGoal(goalId, title) {
      const result = memory.renameGoal(goalId, title);
      if (result.ok) sendGoal(() => ({ type: "rename", goalId, title }));
      return result;
    },
    setGoalPriority(goalId, priority) {
      const result = memory.setGoalPriority(goalId, priority);
      if (result.ok) {
        sendGoal(() => ({ type: "set-priority", goalId, priority }));
      }
      return result;
    },
    setGoalDescription(goalId, description) {
      const result = memory.setGoalDescription(goalId, description);
      if (result.ok) {
        sendGoal(() => ({ type: "set-description", goalId, description }));
      }
      return result;
    },
    deleteGoal(goalId) {
      const result = memory.deleteGoal(goalId);
      if (result.ok) sendGoal(() => ({ type: "delete", goalId }));
      return result;
    },
    restoreGoal(fallback) {
      const existed = goal(fallback.id) !== undefined;
      const result = memory.restoreGoal(fallback);
      const restored = goal(fallback.id);
      if (!result.ok || existed || !restored) return result;
      const reported = new Set(result.refusedLoops.map(refusedDependencyOf));
      send(async () => {
        const answer = await options.database.write({
          type: "restore",
          goal: restored,
        });
        if (!answer.ok) return answer;
        for (const loop of answer.refusedLoops ?? []) {
          if (!reported.has(refusedDependencyOf(loop)))
            options.onLoopRefused(loop);
        }
        readWhileSending = true;
        return answer;
      });
      return result;
    },
    addDependency(dependency) {
      const existed = has(dependency);
      const result = memory.addDependency(dependency);
      if (result.ok && !existed) {
        sendDependency({ type: "add-dependency", dependency });
      }
      return result;
    },
    removeDependency(dependency) {
      const existed = has(dependency);
      const result = memory.removeDependency(dependency);
      if (result.ok && existed) {
        sendDependency({ type: "remove-dependency", dependency });
      }
      return result;
    },
    addSection(input) {
      const result = memory.addSection(input);
      if (!result.ok) return result;
      const { section } = result;
      const { adjacentSectionId, position } = input;
      send(async () => {
        const answer = await options.database.writeSection({
          type: "add-section",
          section,
          ...(adjacentSectionId === undefined
            ? {}
            : { adjacentSectionId: saved(adjacentSectionId), position }),
        });
        if (answer.ok && answer.sectionId !== undefined) {
          savedSectionIds.set(section.id, answer.sectionId);
        }
        if (answer.ok) readWhileSending = true;
        return answer;
      });
      return result;
    },
    moveSection(sectionId, direction) {
      const before = memory.getState().sections;
      const result = memory.moveSection(sectionId, direction);
      const after = memory.getState().sections;
      if (result.ok && after !== before) {
        sendSection(() => ({
          type: "reorder-sections",
          sectionIds: after.map((s) => saved(s.id)),
        }));
      }
      return result;
    },
    renameSection(sectionId, title) {
      const result = memory.renameSection(sectionId, title);
      if (result.ok) {
        sendSection(() => ({
          type: "rename-section",
          sectionId: saved(sectionId),
          title,
        }));
      }
      return result;
    },
    addLesson(input) {
      const result = memory.addLesson(input);
      if (!result.ok) return result;
      const { lesson } = result;
      send(async () => {
        const answer = await options.database.writeSection({
          type: "add-lesson",
          lesson: { ...lesson, sectionId: saved(lesson.sectionId) },
        });
        if (answer.ok && answer.lessonId !== undefined) {
          takeSavedLessonId(lesson.id, answer.lessonId);
        }
        if (answer.ok) readWhileSending = true;
        return answer;
      });
      return result;
    },
    savedLessonId,
    renameLesson(lessonId, title) {
      const result = memory.renameLesson(savedLessonId(lessonId), title);
      if (result.ok) {
        sendSection(() => ({
          type: "rename-lesson",
          lessonId: savedLessonId(lessonId),
          title,
        }));
      }
      return result;
    },
    moveLesson(lessonId, direction) {
      const id = savedLessonId(lessonId);
      const before = memory.getState().lessons;
      const result = memory.moveLesson(id, direction);
      const after = memory.getState().lessons;
      const moved = after.find((l) => l.id === id);
      if (result.ok && after !== before && moved) {
        const sectionId = moved.sectionId;
        sendSection(() => ({
          type: "reorder-lessons",
          sectionId: saved(sectionId),
          lessonIds: after
            .filter((l) => l.sectionId === sectionId)
            .map((l) => savedLessonId(l.id)),
        }));
      }
      return result;
    },
    reorderLessons(sectionId, lessonIds) {
      const before = memory.getState().lessons;
      const ordered = lessonIds.map(savedLessonId);
      const result = memory.reorderLessons(sectionId, ordered);
      if (result.ok && memory.getState().lessons !== before) {
        sendSection(() => ({
          type: "reorder-lessons",
          sectionId: saved(sectionId),
          lessonIds: ordered.map(savedLessonId),
        }));
      }
      return result;
    },
    moveLessonToSection(lessonId, sectionId, beforeLessonId = null) {
      const before = memory.getState().lessons;
      const result = memory.moveLessonToSection(
        savedLessonId(lessonId),
        sectionId,
        beforeLessonId === null ? null : savedLessonId(beforeLessonId)
      );
      if (result.ok && memory.getState().lessons !== before) {
        send(async () => {
          const answer = await options.database.writeSection({
            type: "move-lesson-to-section",
            lessonId: savedLessonId(lessonId),
            targetSectionId: saved(sectionId),
            ...(beforeLessonId === null
              ? {}
              : { beforeLessonId: savedLessonId(beforeLessonId) }),
          });
          if (answer.ok) readWhileSending = true;
          return answer;
        });
      }
      return result;
    },
    deleteLesson(lessonId) {
      const result = memory.deleteLesson(savedLessonId(lessonId));
      if (result.ok) {
        sendSection(() => ({
          type: "delete-lesson",
          lessonId: savedLessonId(lessonId),
        }));
      }
      return result;
    },
    setLessonPriority(lessonId, priority) {
      const result = memory.setLessonPriority(
        savedLessonId(lessonId),
        priority
      );
      if (result.ok) {
        sendSection(() => ({
          type: "set-lesson-priority",
          lessonId: savedLessonId(lessonId),
          priority,
        }));
      }
      return result;
    },
    setGoalLesson(goalId, given) {
      const lessonId = given === null ? null : savedLessonId(given);
      const before = goal(goalId)?.lessonId;
      const result = memory.setGoalLesson(goalId, lessonId);
      if (result.ok && before !== lessonId) {
        sendGoal(() => ({
          type: "set-lesson",
          goalId,
          lessonId: lessonId === null ? null : savedLessonId(lessonId),
        }));
      }
      return result;
    },
    swapGoals(goalId, otherGoalId) {
      const result = memory.swapGoals(goalId, otherGoalId);
      if (result.ok && goalId !== otherGoalId) {
        sendGoal(() => ({ type: "swap", goalId, otherGoalId }));
      }
      return result;
    },
    adoptDatabase(database) {
      if (sending > 0) {
        readWhileSending = true;
        return;
      }
      adopt(database);
    },
    settled: () => queue,
  };
}
