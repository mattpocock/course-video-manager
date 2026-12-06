import type { Rect } from "./planning-layout";

export const LESSON_GOAL_MARGIN = 24;

const centreInside = (goal: Rect, box: Rect) => {
  const x = goal.x + goal.w / 2;
  const y = goal.y + goal.h / 2;
  return x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
};

export function lessonBoxFit(
  box: Rect,
  inside: { heading: number; videos: number; goals: readonly Rect[] }
): { w: number; h: number } {
  const held = inside.goals.filter((goal) => centreInside(goal, box));
  const right = held.map((g) => g.x + g.w - box.x + LESSON_GOAL_MARGIN);
  const bottom = held.map(
    (g) => g.y + g.h - box.y + LESSON_GOAL_MARGIN + inside.videos
  );
  return {
    w: Math.ceil(Math.max(box.w, ...right)),
    h: Math.ceil(Math.max(box.h, inside.heading + inside.videos, ...bottom)),
  };
}
