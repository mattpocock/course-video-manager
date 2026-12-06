import { atom, type Editor, type Signal, type TLShapeId } from "tldraw";
import type { PlanningStore } from "@/packages/planning-diagram/store";
import { goalBoxes } from "./canvas-facts";
import { isLessonShape } from "./lesson-shape-type";
import type { LessonVideos } from "./lesson-videos";

export interface LessonDeleteRequest {
  shapeId: TLShapeId;
  lessonId: string;
  title: string;
}

export interface LessonDeletion {
  readonly request: Signal<LessonDeleteRequest | null>;
  ask(shapeId: TLShapeId): void;
  cancel(): void;
  removeFromDiagram(): void;
  confirm(): void;
}

export const hasVideosMessage = (title: string) =>
  `${title} has Videos, so it can't be deleted. Delete its Videos first.`;

export function createLessonDeletion(
  editor: Editor,
  deps: {
    store: PlanningStore;
    videos: LessonVideos;
    removeFromDiagram: (shapeIds: readonly TLShapeId[]) => void;
    onRefused: (message: string) => void;
  }
): LessonDeletion {
  const { store } = deps;
  const request = atom<LessonDeleteRequest | null>(
    "planning-diagram: lesson delete request",
    null
  );
  const refusedForVideos = (lessonId: string, title: string) => {
    if (deps.videos.of(store.savedLessonId(lessonId)).length === 0)
      return false;
    deps.onRefused(hasVideosMessage(title));
    return true;
  };

  return {
    request,
    ask(shapeId) {
      const shape = editor.getShape(shapeId);
      if (!isLessonShape(shape)) return;
      const { lessonId } = shape.props;
      const lesson = store.getState().lessons.find((l) => l.id === lessonId);
      if (!lesson) return;
      const title = lesson.title || "This Lesson";
      if (refusedForVideos(lessonId, title)) return;
      request.set({ shapeId, lessonId, title });
    },
    cancel() {
      request.set(null);
    },
    removeFromDiagram() {
      const current = request.get();
      request.set(null);
      if (current) deps.removeFromDiagram([current.shapeId]);
    },
    confirm() {
      const current = request.get();
      request.set(null);
      if (!current || refusedForVideos(current.lessonId, current.title)) return;
      const freed = new Set(
        store
          .getState()
          .goals.filter((g) => g.lessonId === current.lessonId)
          .map((g) => g.id)
      );
      if (!store.deleteLesson(current.lessonId).ok) return;
      editor.run(
        () => {
          if (editor.getShape(current.shapeId))
            editor.deleteShapes([current.shapeId]);
          editor.updateShapes(
            goalBoxes(editor)
              .filter((box) => freed.has(box.props.goalId))
              .map((box) => ({
                id: box.id,
                type: box.type,
                props: { sectionId: "" },
              }))
          );
        },
        { history: "ignore" }
      );
    },
  };
}
