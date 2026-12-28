import { atom, computed, type Signal } from "tldraw";
import type { LessonMove } from "@/packages/lesson-reorder";
import type {
  PlanningState,
  PlanningStore,
} from "@/packages/planning-diagram/store";
import { previewOrderFlags } from "./order-flag-preview";
import type { PlanningRuntime } from "./planning-runtime-api";

export function createLessonOrdering(
  store: PlanningStore,
  state: Signal<PlanningState>
) {
  const previewed = atom<LessonMove | null>(
    "planning-diagram: previewed lesson move",
    null
  );
  const orderFlagPreview = computed(
    "planning-diagram: order flag preview",
    () => {
      const move = previewed.get();
      return move ? previewOrderFlags(state.get(), move) : null;
    }
  );
  return {
    orderFlagPreview,
    previewLessonMove: (move) => previewed.set(move),
    moveLessonToSection(lessonId, sectionId, beforeLessonId = null) {
      store.moveLessonToSection(lessonId, sectionId, beforeLessonId);
    },
    reorderLessons(sectionId, lessonIds) {
      store.reorderLessons(sectionId, lessonIds);
    },
  } satisfies Pick<
    PlanningRuntime,
    | "orderFlagPreview"
    | "previewLessonMove"
    | "moveLessonToSection"
    | "reorderLessons"
  >;
}
