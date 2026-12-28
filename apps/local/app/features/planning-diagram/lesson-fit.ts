import type { Rect } from "./planning-layout";

export function lessonBoxFit(
  box: Rect,
  inside: { heading: number; videos: number }
): { w: number; h: number } {
  return {
    w: Math.ceil(box.w),
    h: Math.ceil(Math.max(box.h, inside.heading + inside.videos)),
  };
}
