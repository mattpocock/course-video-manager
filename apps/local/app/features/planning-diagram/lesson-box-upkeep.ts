import { react, type Editor, type Signal, type TLShapeId } from "tldraw";
import type { PlanningState } from "@/packages/planning-diagram/store";
import { goalBoxes, lessonBoxes } from "./canvas-facts";
import { lessonBoxFit } from "./lesson-fit";
import { isMidGesture } from "./planning-sync";

export interface LessonBoxRoom {
  heading: number;
  videos: number;
}

export interface LessonBoxUpkeep {
  followLessons(): void;
  fit(shapeId: TLShapeId, room: LessonBoxRoom): void;
  dispose(): void;
}

export function attachLessonBoxUpkeep(
  editor: Editor,
  state: Signal<PlanningState>
): LessonBoxUpkeep {
  const rooms = new Map<TLShapeId, LessonBoxRoom>();
  const busy = () => isMidGesture(editor) || editor.isIn("select.resizing");
  const bounds = (shapeId: TLShapeId) => {
    const b = editor.getShapePageBounds(shapeId);
    return b ? [{ x: b.x, y: b.y, w: b.w, h: b.h }] : [];
  };

  const fitAll = () => {
    if (busy()) return;
    const updates = lessonBoxes(editor).flatMap((box) => {
      const [rect] = bounds(box.id);
      if (!rect) return [];
      const held = new Set(
        state
          .get()
          .goals.filter((g) => g.lessonId === box.props.lessonId)
          .map((g) => g.id)
      );
      const goals = goalBoxes(editor)
        .filter((g) => held.has(g.props.goalId))
        .flatMap((g) => bounds(g.id));
      const room = rooms.get(box.id) ?? { heading: 0, videos: 0 };
      const size = lessonBoxFit(rect, { ...room, goals });
      if (size.w <= box.props.w && size.h <= box.props.h) return [];
      return [{ id: box.id, type: box.type, props: size }];
    });
    if (updates.length === 0) return;
    editor.run(() => editor.updateShapes(updates), { history: "ignore" });
  };

  const followLessons = () => {
    const { lessons } = state.get();
    const updates = lessonBoxes(editor).flatMap((box) => {
      const live = lessons.find((l) => l.id === box.props.lessonId);
      if (!live) return [];
      if (
        live.title === box.props.seenTitle &&
        live.sectionId === box.props.sectionId
      ) {
        return [];
      }
      return [
        {
          id: box.id,
          type: box.type,
          props: { seenTitle: live.title, sectionId: live.sectionId },
        },
      ];
    });
    if (updates.length === 0) return;
    editor.run(() => editor.updateShapes(updates), { history: "ignore" });
  };

  const stopFollowing = react("planning-diagram: follow Lessons", () => {
    state.get();
    lessonBoxes(editor);
    editor.timers.requestAnimationFrame(followLessons);
  });
  const stopFitting = react("planning-diagram: fit Lesson boxes", () => {
    state.get();
    for (const box of lessonBoxes(editor)) editor.getShapePageBounds(box);
    for (const box of goalBoxes(editor)) editor.getShapePageBounds(box);
    if (!busy()) editor.timers.requestAnimationFrame(fitAll);
  });

  return {
    followLessons,
    fit(shapeId, room) {
      const before = rooms.get(shapeId);
      if (before?.heading === room.heading && before.videos === room.videos)
        return;
      rooms.set(shapeId, room);
      fitAll();
    },
    dispose() {
      stopFollowing();
      stopFitting();
    },
  };
}
