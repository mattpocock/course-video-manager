import { compareOrderStrings } from "./sort-by-order.js";

type Ordered = { readonly order: string };

export type TimelineRows<C extends Ordered, H extends Ordered, M = never> = {
  readonly clips: readonly C[];
  readonly chapters: readonly H[];
  readonly clipMockups?: readonly M[];
};

export type TimelineEntry<C extends Ordered, H extends Ordered, M = never> =
  | { readonly type: "clip"; readonly order: string; readonly data: C }
  | { readonly type: "chapter"; readonly order: string; readonly data: H }
  | ([M] extends [never]
      ? never
      : {
          readonly type: "clipMockup";
          readonly order: string;
          readonly data: M;
        });

export const mergeTimeline = <
  C extends Ordered,
  H extends Ordered,
  M extends Ordered = never,
>(
  rows: TimelineRows<C, H, M>
): TimelineEntry<C, H, M>[] =>
  [
    ...rows.clips.map(
      (data) => ({ type: "clip", order: data.order, data }) as const
    ),
    ...rows.chapters.map(
      (data) => ({ type: "chapter", order: data.order, data }) as const
    ),
    ...(rows.clipMockups ?? []).map(
      (data) => ({ type: "clipMockup", order: data.order, data }) as const
    ),
  ]
    .sort((a, b) => compareOrderStrings(a.order, b.order))
    .map((entry) => entry as TimelineEntry<C, H, M>);

export type TimelineKey = {
  readonly type: "clip" | "chapter" | "clipMockup";
  readonly id: string;
  readonly order: string;
};

type Identified = Ordered & { readonly id: string };

export const timelineKeys = (
  items: readonly TimelineEntry<Identified, Identified, Identified>[]
): TimelineKey[] =>
  items.map((item) => ({
    type: item.type,
    id: item.data.id,
    order: item.order,
  }));

export const endOfChapter = (
  items: readonly TimelineKey[],
  chapterId: string
) => {
  const at = items.findIndex(
    (item) => item.type === "chapter" && item.id === chapterId
  );
  const next = items.findIndex((item, i) => i > at && item.type === "chapter");
  return next === -1 ? items.length : next;
};

export const chapterAboveIndex = (items: readonly TimelineKey[], at: number) =>
  items.slice(0, at).findLast((item) => item.type === "chapter")?.id ?? null;

export const chapterAboveKey = (items: readonly TimelineKey[], order: string) =>
  items.findLast(
    (item) =>
      item.type === "chapter" && compareOrderStrings(item.order, order) < 0
  )?.id ?? null;
