import { atom, computed, type Signal } from "tldraw";
import {
  planLessonDependencySync,
  planningFlagsInputOf,
  type LessonDependencyChange,
} from "@/packages/planning-diagram/flags";
import type {
  PlanningState,
  PlanningStore,
} from "@/packages/planning-diagram/store";

export interface LessonDependencySync {
  readonly plan: Signal<readonly LessonDependencyChange[]>;
  readonly preview: Signal<readonly LessonDependencyChange[] | null>;
  readonly canUndo: Signal<boolean>;
  open(): void;
  cancel(): void;
  confirm(): void;
  undo(): void;
}

export function createLessonDependencySync(
  store: PlanningStore,
  state: Signal<PlanningState>
): LessonDependencySync {
  const plan = computed("planning-diagram: lesson dependency sync", () =>
    planLessonDependencySync(planningFlagsInputOf(state.get()))
  );
  const preview = atom<readonly LessonDependencyChange[] | null>(
    "planning-diagram: lesson dependency sync preview",
    null
  );
  const synced = atom<readonly SyncedLesson[] | null>(
    "planning-diagram: the last lesson dependency sync",
    null
  );
  const dependenciesOf = (lessonId: string) =>
    state.get().lessons.find((l) => l.id === lessonId)?.dependencies ?? [];
  const canUndo = computed(
    "planning-diagram: can undo lesson dependency sync",
    () =>
      synced
        .get()
        ?.every(({ lessonId, after }) =>
          sameIds(dependenciesOf(lessonId), after)
        ) ?? false
  );

  return {
    plan,
    preview,
    canUndo,
    open() {
      const changes = plan.get();
      if (changes.length > 0) preview.set(changes);
    },
    cancel() {
      preview.set(null);
    },
    confirm() {
      const changes = preview.get();
      preview.set(null);
      if (!changes) return;
      synced.set(
        changes.map(({ lessonId, dependencies }) => ({
          lessonId,
          before: dependenciesOf(lessonId),
          after: dependencies,
        }))
      );
      for (const { lessonId, dependencies } of changes) {
        store.setLessonDependencies(lessonId, dependencies);
      }
    },
    undo() {
      const last = canUndo.get() ? synced.get() : null;
      synced.set(null);
      for (const { lessonId, before } of last ?? []) {
        store.setLessonDependencies(lessonId, before);
      }
    },
  };
}

interface SyncedLesson {
  lessonId: string;
  before: readonly string[];
  after: readonly string[];
}

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);
