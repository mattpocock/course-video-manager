import type { Rect } from "./planning-layout";

const PAD = 24;
const TITLE_SPACE = 72;
const GAP = 24;
const MAX_GROWTH = 100;

const collides = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const inside = (p: { x: number; y: number }, r: Rect) =>
  p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;

export interface GoalSpotsInLessons {
  goals: Map<string, { x: number; y: number }>;
  lessonHeights: Map<string, number>;
}

export function spotsInsideLessons(
  canvas: {
    goals: readonly { goalId: string; rect: Rect }[];
    lessons: readonly { lessonId: string; rect: Rect }[];
  },
  strays: ReadonlyMap<string, readonly string[]>
): GoalSpotsInLessons {
  const moving = new Set([...strays.values()].flat());
  const occupied: Rect[] = canvas.goals
    .filter((g) => !moving.has(g.goalId))
    .map((g) => g.rect);
  const goals = new Map<string, { x: number; y: number }>();
  const lessonHeights = new Map<string, number>();

  for (const [lessonId, goalIds] of strays) {
    const box = canvas.lessons.find((l) => l.lessonId === lessonId)?.rect;
    if (!box) continue;
    const others = canvas.lessons
      .filter((l) => l.lessonId !== lessonId)
      .map((l) => l.rect);
    let h = box.h;

    const freeSpot = (size: { w: number; h: number }) => {
      const left =
        size.w + 2 * PAD > box.w ? box.x + box.w / 2 - size.w / 2 : box.x + PAD;
      for (let y = box.y + TITLE_SPACE; y + size.h <= box.y + h - PAD;) {
        for (let x = left; x === left || x + size.w <= box.x + box.w - PAD;) {
          const spot = { x, y, ...size };
          const centre = { x: x + size.w / 2, y: y + size.h / 2 };
          if (
            !occupied.some((r) => collides(r, spot)) &&
            !others.some((r) => inside(centre, r))
          ) {
            return spot;
          }
          x += size.w + GAP;
        }
        y += size.h + GAP;
      }
      return null;
    };

    for (const goalId of goalIds) {
      const rect = canvas.goals.find((g) => g.goalId === goalId)?.rect;
      if (!rect) continue;
      const size = { w: rect.w, h: rect.h };
      let spot = freeSpot(size);
      for (let grown = 0; !spot && grown < MAX_GROWTH; grown++) {
        h = Math.max(h + size.h + GAP, TITLE_SPACE + size.h + PAD);
        spot = freeSpot(size);
      }
      if (!spot) continue;
      occupied.push(spot);
      goals.set(goalId, { x: spot.x, y: spot.y });
    }
    if (h !== box.h) lessonHeights.set(lessonId, h);
  }

  return { goals, lessonHeights };
}
