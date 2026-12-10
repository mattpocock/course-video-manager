import { generateNKeysBetween } from "fractional-indexing";
import type { TimelineKey } from "./timeline.js";

type Items = readonly TimelineKey[];

const pastClipMockups = (items: Items, from: number) => {
  let at = from;
  while (items[at]?.type === "clipMockup") at++;
  return at;
};

const boundsAt = (items: Items, at: number) => ({
  prevOrder: items[at - 1]?.order ?? null,
  nextOrder: items[at]?.order ?? null,
});

export const chapterBoundsAfter = (items: Items, index: number) =>
  boundsAt(items, pastClipMockups(items, index + 1));

const chapterWithItsClipMockups = (items: Items, chapterId: string) => {
  const start = items.findIndex(
    (item) => item.type === "chapter" && item.id === chapterId
  );
  if (start === -1) return null;
  const end = pastClipMockups(items, start + 1);
  return {
    start,
    run: items.slice(start, end),
    rest: [...items.slice(0, start), ...items.slice(end)],
  };
};

const rekeyedAt = (run: Items, rest: Items, at: number): TimelineKey[] => {
  const { prevOrder, nextOrder } = boundsAt(rest, at);
  const keys = generateNKeysBetween(prevOrder, nextOrder, run.length);
  return run.flatMap((item, i) => {
    const order = keys[i];
    return order === undefined ? [] : [{ ...item, order }];
  });
};

const stepTarget = (
  rest: Items,
  start: number,
  direction: "up" | "down"
): number | null => {
  if (direction === "down") {
    const next = rest[start];
    if (next === undefined) return null;
    return next.type === "chapter"
      ? pastClipMockups(rest, start + 1)
      : start + 1;
  }
  let at = start - 1;
  while (rest[at]?.type === "clipMockup") at--;
  return at < 0 ? null : at;
};

export const chapterStepped = (
  items: Items,
  chapterId: string,
  direction: "up" | "down"
): TimelineKey[] | null => {
  const found = chapterWithItsClipMockups(items, chapterId);
  if (found === null) return null;
  const at = stepTarget(found.rest, found.start, direction);
  return at === null ? null : rekeyedAt(found.run, found.rest, at);
};

export const chapterMovedBefore = (
  items: Items,
  chapterId: string,
  beforeItemId: string | null
): TimelineKey[] | null => {
  const found = chapterWithItsClipMockups(items, chapterId);
  if (found === null) return null;
  if (found.run.some((item) => item.id === beforeItemId)) return [];
  const anchor =
    beforeItemId === null
      ? found.rest.length
      : found.rest.findIndex((item) => item.id === beforeItemId);
  if (anchor === -1) return null;
  return rekeyedAt(found.run, found.rest, pastClipMockups(found.rest, anchor));
};
