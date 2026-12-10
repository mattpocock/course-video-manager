import { compareOrderStrings } from "./sort-by-order.js";

type Ordered = { readonly order: string };

export type TimelineRows<C extends Ordered, H extends Ordered> = {
  readonly clips: readonly C[];
  readonly chapters: readonly H[];
};

export type TimelineEntry<C extends Ordered, H extends Ordered> =
  | { readonly type: "clip"; readonly order: string; readonly data: C }
  | { readonly type: "chapter"; readonly order: string; readonly data: H };

export const mergeTimeline = <C extends Ordered, H extends Ordered>(
  rows: TimelineRows<C, H>
): TimelineEntry<C, H>[] =>
  [
    ...rows.clips.map((data): TimelineEntry<C, H> => ({
      type: "clip",
      order: data.order,
      data,
    })),
    ...rows.chapters.map((data): TimelineEntry<C, H> => ({
      type: "chapter",
      order: data.order,
      data,
    })),
  ].sort((a, b) => compareOrderStrings(a.order, b.order));

export type TimelineKey = {
  readonly type: TimelineEntry<Ordered, Ordered>["type"];
  readonly id: string;
  readonly order: string;
};

export const timelineKeys = (
  items: readonly TimelineEntry<
    Ordered & { readonly id: string },
    Ordered & { readonly id: string }
  >[]
): TimelineKey[] =>
  items.map((item) => ({
    type: item.type,
    id: item.data.id,
    order: item.order,
  }));
