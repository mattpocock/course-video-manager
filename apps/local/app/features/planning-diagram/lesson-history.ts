import type { Editor, TLDocument } from "tldraw";
import type { LessonMove } from "@/packages/lesson-reorder";
import { applyLessonMove, type LessonMoveWrites } from "./order-flag-preview";
import {
  isLessonPriority,
  type LessonPriority,
  type PlanningStore,
} from "@/packages/planning-diagram/store";

const META_KEY = "lessonChanges";

export interface GoalLessonChange {
  goalId: string;
  before: string | null;
  after: string | null;
}

export interface LessonPriorityChange {
  lessonId: string;
  before: LessonPriority;
  after: LessonPriority;
}

export interface LessonMoveChange {
  before: LessonMove[];
  after: LessonMove[];
}

export interface LessonChanges {
  goalLessons: GoalLessonChange[];
  lessonPriorities: LessonPriorityChange[];
  lessonMoves?: LessonMoveChange;
}

interface StoredLessonChanges extends LessonChanges {
  step: number;
  lessonMoves: LessonMoveChange;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const idOrNull = (value: unknown) =>
  typeof value === "string" && value !== "" ? value : null;

const asGoalLesson = (value: unknown): GoalLessonChange[] =>
  isRecord(value) && typeof value.goalId === "string"
    ? [
        {
          goalId: value.goalId,
          before: idOrNull(value.before),
          after: idOrNull(value.after),
        },
      ]
    : [];

const asLessonPriority = (value: unknown): LessonPriorityChange[] =>
  isRecord(value) &&
  typeof value.lessonId === "string" &&
  typeof value.before === "number" &&
  typeof value.after === "number" &&
  isLessonPriority(value.before) &&
  isLessonPriority(value.after)
    ? [{ lessonId: value.lessonId, before: value.before, after: value.after }]
    : [];

const isIdList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((id) => typeof id === "string");

const asLessonMove = (value: unknown): LessonMove[] => {
  if (!isRecord(value) || !isIdList(value.lessonIds)) return [];
  const lessonIds = [...value.lessonIds];
  if (value.kind === "reorder" && typeof value.sectionId === "string") {
    return [{ kind: "reorder", sectionId: value.sectionId, lessonIds }];
  }
  if (
    value.kind === "move-to-section" &&
    typeof value.targetSectionId === "string"
  ) {
    return [
      {
        kind: "move-to-section",
        lessonIds,
        targetSectionId: value.targetSectionId,
        beforeLessonId: idOrNull(value.beforeLessonId),
      },
    ];
  }
  return [];
};

const listOf = <T>(value: unknown, read: (item: unknown) => T[]): T[] =>
  Array.isArray(value) ? value.flatMap(read) : [];

function readLessonChanges(document: TLDocument): StoredLessonChanges {
  const stored = document.meta[META_KEY];
  if (!isRecord(stored)) {
    return {
      step: 0,
      goalLessons: [],
      lessonPriorities: [],
      lessonMoves: { before: [], after: [] },
    };
  }
  const moves = isRecord(stored.lessonMoves) ? stored.lessonMoves : {};
  return {
    step: typeof stored.step === "number" ? stored.step : 0,
    goalLessons: listOf(stored.goalLessons, asGoalLesson),
    lessonPriorities: listOf(stored.lessonPriorities, asLessonPriority),
    lessonMoves: {
      before: listOf(moves.before, asLessonMove),
      after: listOf(moves.after, asLessonMove),
    },
  };
}

export function writeLessonChanges(editor: Editor, changes: LessonChanges) {
  const document = editor.getDocumentSettings();
  const { step } = readLessonChanges(document);
  editor.store.put([
    {
      ...document,
      meta: {
        ...document.meta,
        [META_KEY]: {
          step: step + 1,
          goalLessons: changes.goalLessons.map((c) => ({ ...c })),
          lessonPriorities: changes.lessonPriorities.map((c) => ({ ...c })),
          lessonMoves: {
            before: changes.lessonMoves?.before ?? [],
            after: changes.lessonMoves?.after ?? [],
          },
        },
      },
    },
  ]);
}

export interface LessonChangesToRestore {
  goalLessons: { goalId: string; lessonId: string | null }[];
  lessonPriorities: { lessonId: string; priority: LessonPriority }[];
  lessonMoves: LessonMove[];
}

function lessonChangesReplay(
  before: TLDocument,
  after: TLDocument
): LessonChangesToRestore | null {
  const prev = readLessonChanges(before);
  const next = readLessonChanges(after);
  if (next.step === prev.step) return null;
  const undo = next.step < prev.step;
  const changes = undo ? prev : next;
  return {
    goalLessons: changes.goalLessons.map((c) => ({
      goalId: c.goalId,
      lessonId: undo ? c.before : c.after,
    })),
    lessonPriorities: changes.lessonPriorities.map((c) => ({
      lessonId: c.lessonId,
      priority: undo ? c.before : c.after,
    })),
    lessonMoves: undo ? changes.lessonMoves.before : changes.lessonMoves.after,
  };
}

export function replayLessonChanges(
  editor: Editor,
  deps: {
    replaying: () => boolean;
    restoreGoalLessons: (
      changes: LessonChangesToRestore["goalLessons"]
    ) => void;
    store: LessonMoveWrites &
      Pick<PlanningStore, "getState" | "setLessonPriority">;
  }
): () => void {
  return editor.sideEffects.registerAfterChangeHandler(
    "document",
    (prev, next) => {
      if (!deps.replaying()) return;
      const replay = lessonChangesReplay(prev, next);
      if (!replay) return;
      deps.restoreGoalLessons(replay.goalLessons);
      for (const { lessonId, priority } of replay.lessonPriorities) {
        if (deps.store.getState().lessons.some((l) => l.id === lessonId))
          deps.store.setLessonPriority(lessonId, priority);
      }
      for (const move of replay.lessonMoves) {
        applyLessonMove(deps.store, move);
      }
    }
  );
}
