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
  strays: ReadonlyMap<string, readonly string[]>,
  growableLessons: ReadonlySet<string>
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

    const gridSpots = (size: { w: number; h: number }) => {
      const narrow = size.w + 2 * PAD > box.w;
      const left = narrow ? box.x + box.w / 2 - size.w / 2 : box.x + PAD;
      const columns = narrow
        ? 1
        : Math.floor((box.w - 2 * PAD + GAP) / (size.w + GAP));
      const rows = Math.floor((h - TITLE_SPACE - PAD + GAP) / (size.h + GAP));
      return Array.from({ length: Math.max(rows, 0) * columns }, (_, i) => ({
        x: left + (i % columns) * (size.w + GAP),
        y: box.y + TITLE_SPACE + Math.floor(i / columns) * (size.h + GAP),
        ...size,
      })).filter(
        (spot) =>
          !others.some((r) =>
            inside({ x: spot.x + spot.w / 2, y: spot.y + spot.h / 2 }, r)
          )
      );
    };
    const clearOfGoals = (size: { w: number; h: number }) =>
      gridSpots(size).find((spot) => !occupied.some((r) => collides(r, spot)));
    const growthMeetsAnotherLesson = (grownH: number) =>
      others.some(
        (r) => collides({ ...box, h: grownH }, r) && !collides({ ...box, h }, r)
      );

    for (const goalId of goalIds) {
      const rect = canvas.goals.find((g) => g.goalId === goalId)?.rect;
      if (!rect) continue;
      const size = { w: rect.w, h: rect.h };
      let spot = clearOfGoals(size);
      const growths = growableLessons.has(lessonId) ? MAX_GROWTH : 0;
      for (let grown = 0; !spot && grown < growths; grown++) {
        const grownH = Math.max(h + size.h + GAP, TITLE_SPACE + size.h + PAD);
        if (growthMeetsAnotherLesson(grownH)) break;
        h = grownH;
        spot = clearOfGoals(size);
      }
      spot ??= gridSpots(size)[0] ?? {
        x: box.x + box.w / 2 - size.w / 2,
        y: box.y + h / 2 - size.h / 2,
        ...size,
      };
      occupied.push(spot);
      goals.set(goalId, { x: spot.x, y: spot.y });
    }
    if (h !== box.h) lessonHeights.set(lessonId, h);
  }

  return { goals, lessonHeights };
}
