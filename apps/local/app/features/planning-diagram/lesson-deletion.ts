import { atom, type Editor, type Signal, type TLShapeId } from "tldraw";
import type { PlanningStore } from "@/packages/planning-diagram/store";
import { goalBoxes } from "./canvas-facts";
import { LEARNING_GOAL_SHAPE_TYPE } from "./learning-goal-shape-type";
import { writeLessonChanges } from "./lesson-history";
import { isLessonShape } from "./lesson-shape-type";
import type { LessonVideos } from "./lesson-videos";
import { lessonHasVideosMessage } from "@/services/lesson-has-videos-message";

export interface LessonToDelete {
  shapeId: TLShapeId;
  lessonId: string;
  title: string;
}

interface DeletedShapes {
  lessons: LessonToDelete[];
  boxesOfDeletedLessons: TLShapeId[];
  notLessonBoxes: TLShapeId[];
}

export type RestOfSelection = "delete" | "unplace";

export interface LessonDeleteRequest extends DeletedShapes {
  titleWithVideos: string | null;
  rest: RestOfSelection;
}

export interface LessonDeletion {
  readonly request: Signal<LessonDeleteRequest | null>;
  ask(shapeIds: readonly TLShapeId[], rest?: RestOfSelection): void;
  cancel(): void;
  removeFromDiagram(): void;
  confirm(): void;
  dispose(): void;
}

export function createLessonDeletion(
  editor: Editor,
  deps: {
    store: PlanningStore;
    videos: LessonVideos;
    removeFromDiagram: (shapeIds: readonly TLShapeId[]) => void;
    deleteRest: (shapeIds: readonly TLShapeId[]) => void;
    unplaceRest: (shapeIds: readonly TLShapeId[]) => void;
    onRefused: (message: string) => void;
  }
): LessonDeletion {
  const { store } = deps;
  const request = atom<LessonDeleteRequest | null>(
    "planning-diagram: lesson delete request",
    null
  );
  let choosing = 0;
  const chosen = (run: () => void) => {
    choosing++;
    try {
      run();
    } finally {
      choosing--;
    }
  };
  const withVideos = (lessons: readonly LessonToDelete[]) =>
    lessons.find(
      (l) => deps.videos.of(store.savedLessonId(l.lessonId)).length > 0
    ) ?? null;

  const sortInto = (into: DeletedShapes, shapeId: TLShapeId) => {
    const shape = editor.getShape(shapeId);
    if (!shape) return;
    if (!isLessonShape(shape)) {
      into.notLessonBoxes.push(shapeId);
      return;
    }
    const lesson = store
      .getState()
      .lessons.find((l) => l.id === shape.props.lessonId);
    if (!lesson) {
      into.boxesOfDeletedLessons.push(shapeId);
      return;
    }
    into.lessons.push({
      shapeId,
      lessonId: lesson.id,
      title: lesson.title || "This Lesson",
    });
  };

  const handRest = (shapeIds: TLShapeId[], rest: RestOfSelection) =>
    rest === "delete" ? deps.deleteRest(shapeIds) : deps.unplaceRest(shapeIds);

  const sortedOnto = (
    current: LessonDeleteRequest | null,
    shapeIds: readonly TLShapeId[]
  ): DeletedShapes => {
    const sorted: DeletedShapes = {
      lessons: [...(current?.lessons ?? [])],
      boxesOfDeletedLessons: [...(current?.boxesOfDeletedLessons ?? [])],
      notLessonBoxes: [...(current?.notLessonBoxes ?? [])],
    };
    const seen = new Set([
      ...sorted.lessons.map((l) => l.shapeId),
      ...sorted.boxesOfDeletedLessons,
      ...sorted.notLessonBoxes,
    ]);
    for (const shapeId of new Set(shapeIds)) {
      if (!seen.has(shapeId)) sortInto(sorted, shapeId);
    }
    return sorted;
  };

  const ask = (
    shapeIds: readonly TLShapeId[],
    rest: RestOfSelection = "delete"
  ) => {
    const current = request.get();
    const sorted = sortedOnto(current, shapeIds);
    if (sorted.lessons.length === 0 && !current) {
      const stale = sorted.boxesOfDeletedLessons;
      if (stale.length > 0) chosen(() => deps.removeFromDiagram(stale));
      if (sorted.notLessonBoxes.length > 0)
        handRest(sorted.notLessonBoxes, rest);
      return;
    }
    request.set({
      ...sorted,
      rest: current?.rest ?? rest,
      titleWithVideos: withVideos(sorted.lessons)?.title ?? null,
    });
  };

  const handOnRest = (current: LessonDeleteRequest) => {
    const rest = current.notLessonBoxes.filter((id) => editor.getShape(id));
    if (rest.length > 0) handRest(rest, current.rest);
  };

  const stopGuardingTheEraser = editor.sideEffects.registerBeforeDeleteHandler(
    "shape",
    (shape) => {
      if (!isLessonShape(shape) || choosing > 0 || !editor.isIn("eraser"))
        return;
      ask([shape.id]);
      return false;
    }
  );

  return {
    request,
    ask,
    cancel() {
      request.set(null);
    },
    removeFromDiagram() {
      const current = request.get();
      request.set(null);
      if (!current) return;
      chosen(() =>
        deps.removeFromDiagram([
          ...current.lessons.map((l) => l.shapeId),
          ...current.boxesOfDeletedLessons,
        ])
      );
      handOnRest(current);
    },
    confirm() {
      const current = request.get();
      if (!current) return;
      const blocked = withVideos(current.lessons);
      if (blocked) {
        deps.onRefused(lessonHasVideosMessage(blocked.title));
        return;
      }
      request.set(null);
      const stale = current.boxesOfDeletedLessons;
      if (stale.length > 0) chosen(() => deps.removeFromDiagram(stale));
      const freed = new Set<string>();
      const boxes: TLShapeId[] = [];
      for (const lesson of current.lessons) {
        const members = store
          .getState()
          .goals.filter((g) => g.lessonId === lesson.lessonId)
          .map((g) => g.id);
        if (!store.deleteLesson(lesson.lessonId).ok) continue;
        for (const id of members) freed.add(id);
        boxes.push(lesson.shapeId);
      }
      chosen(() =>
        editor.run(
          () => {
            const live = boxes.filter((id) => editor.getShape(id));
            if (live.length > 0) editor.deleteShapes(live);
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
        )
      );
      handOnRest(current);
    },
    dispose: stopGuardingTheEraser,
  };
}

export function removeBoxesFreeingLessonGoals(
  editor: Editor,
  store: PlanningStore,
  shapeIds: readonly TLShapeId[]
) {
  editor.markHistoryStoppingPoint("planning: remove from diagram");
  const removed = new Set(
    shapeIds.flatMap((shapeId) => {
      const shape = editor.getShape(shapeId);
      return isLessonShape(shape) ? [shape.props.lessonId] : [];
    })
  );
  const freed = store
    .getState()
    .goals.filter((g) => g.lessonId !== null && removed.has(g.lessonId))
    .filter((g) => store.setGoalLesson(g.id, null).ok)
    .map((g) => ({ goalId: g.id, before: g.lessonId, after: null }));
  editor.run(() => {
    if (freed.length > 0) {
      writeLessonChanges(editor, { goalLessons: freed, lessonPriorities: [] });
      const ids = new Set(freed.map((c) => c.goalId));
      editor.updateShapes(
        goalBoxes(editor)
          .filter((box) => ids.has(box.props.goalId))
          .map((box) => ({
            id: box.id,
            type: LEARNING_GOAL_SHAPE_TYPE,
            props: { sectionId: "" },
          }))
      );
    }
    editor.deleteShapes([...shapeIds]);
  });
}
