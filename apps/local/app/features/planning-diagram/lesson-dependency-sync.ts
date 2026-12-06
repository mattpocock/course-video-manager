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
  const before = atom<
    readonly { lessonId: string; dependencies: readonly string[] }[] | null
  >("planning-diagram: before the lesson dependency sync", null);

  return {
    plan,
    preview,
    canUndo: computed(
      "planning-diagram: can undo lesson dependency sync",
      () => before.get() !== null
    ),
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
      const { lessons } = store.getState();
      before.set(
        changes.map(({ lessonId }) => ({
          lessonId,
          dependencies:
            lessons.find((l) => l.id === lessonId)?.dependencies ?? [],
        }))
      );
      for (const { lessonId, dependencies } of changes) {
        store.setLessonDependencies(lessonId, dependencies);
      }
    },
    undo() {
      const previous = before.get();
      before.set(null);
      for (const { lessonId, dependencies } of previous ?? []) {
        store.setLessonDependencies(lessonId, dependencies);
      }
    },
  };
}
