import { react, type Editor, type Signal } from "tldraw";
import type { PlanningState } from "@/packages/planning-diagram/store";
import { lessonBoxes } from "./canvas-facts";

export interface LessonBoxUpkeep {
  followLessons(): void;
  dispose(): void;
}

export function attachLessonBoxUpkeep(
  editor: Editor,
  state: Signal<PlanningState>
): LessonBoxUpkeep {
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

  return {
    followLessons,
    dispose() {
      stopFollowing();
    },
  };
}
