import { atom, computed, type Editor, type Signal } from "tldraw";
import { undoLessonMove, type LessonMove } from "@/packages/lesson-reorder";
import type {
  PlanningState,
  PlanningStore,
} from "@/packages/planning-diagram/store";
import { writeLessonChanges } from "./lesson-history";
import { applyLessonMove, previewOrderFlags } from "./order-flag-preview";
import type { PlanningRuntime } from "./planning-runtime-api";

const sectionsOf = ({ sections, lessons }: PlanningState) =>
  sections.map((section) => ({
    id: section.id,
    lessons: lessons.filter((l) => l.sectionId === section.id),
  }));

export function createLessonOrdering(
  editor: Editor,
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
    moveLessons(move) {
      const before = undoLessonMove(sectionsOf(store.getState()), move);
      editor.markHistoryStoppingPoint("planning: move lessons");
      applyLessonMove(store, move);
      writeLessonChanges(editor, {
        goalLessons: [],
        lessonPriorities: [],
        lessonMoves: { before, after: [move] },
      });
    },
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
    | "moveLessons"
    | "moveLessonToSection"
    | "reorderLessons"
  >;
}
