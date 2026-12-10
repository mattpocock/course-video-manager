import { describe, it, expect } from "vitest";
import { generateNKeysBetween } from "fractional-indexing";
import {
  chapterBoundsAfter,
  chapterMovedBefore,
  chapterStepped,
} from "./timeline-chapter-moves.js";
import { compareOrderStrings } from "./sort-by-order.js";
import type { TimelineKey } from "./timeline.js";

const typeOf = (id: string): TimelineKey["type"] =>
  /^[A-Z]$/.test(id) ? "chapter" : id.startsWith("x") ? "clip" : "clipMockup";

const timeline = (...ids: string[]): TimelineKey[] => {
  const keys = generateNKeysBetween(null, null, ids.length);
  return ids.map((id, i) => ({ type: typeOf(id), id, order: keys[i] ?? "" }));
};

const applied = (
  items: readonly TimelineKey[],
  rekeyed: readonly TimelineKey[] | null
) => {
  const next = new Map((rekeyed ?? []).map((item) => [item.id, item.order]));
  return items
    .map((item) => ({ ...item, order: next.get(item.id) ?? item.order }))
    .sort((a, b) => compareOrderStrings(a.order, b.order))
    .map((item) => item.id);
};

const between = (items: readonly TimelineKey[], index: number) => {
  const { prevOrder, nextOrder } = chapterBoundsAfter(items, index);
  const [order = ""] = generateNKeysBetween(prevOrder, nextOrder, 1);
  return applied([...items, { type: "chapter", id: "N", order }], []);
};

describe("chapterBoundsAfter", () => {
  it("puts a Chapter added after a Chapter past that Chapter's Clip Mockups", () => {
    const items = timeline("A", "a1", "a2", "B", "b1");
    expect(between(items, 0)).toEqual(["A", "a1", "a2", "N", "B", "b1"]);
  });

  it("puts a Chapter added after a Clip past the Clip Mockups trailing it", () => {
    const items = timeline("A", "x1", "a1", "x2");
    expect(between(items, 1)).toEqual(["A", "x1", "a1", "N", "x2"]);
  });

  it("puts it straight after an item no Clip Mockup follows", () => {
    const items = timeline("A", "x1", "x2");
    expect(between(items, 1)).toEqual(["A", "x1", "N", "x2"]);
  });
});

describe("chapterStepped", () => {
  it("moves a Chapter down past the next Chapter and its Clip Mockups, carrying its own", () => {
    const items = timeline("A", "a1", "a2", "B", "b1");
    expect(applied(items, chapterStepped(items, "A", "down"))).toEqual([
      "B",
      "b1",
      "A",
      "a1",
      "a2",
    ]);
  });

  it("moves a Chapter up past the previous Chapter and its Clip Mockups, carrying its own", () => {
    const items = timeline("A", "a1", "a2", "B", "b1", "C");
    expect(applied(items, chapterStepped(items, "B", "up"))).toEqual([
      "B",
      "b1",
      "A",
      "a1",
      "a2",
      "C",
    ]);
  });

  it("steps one Clip at a time, as before", () => {
    const items = timeline("A", "x1", "B", "b1", "x2");
    expect(applied(items, chapterStepped(items, "B", "up"))).toEqual([
      "A",
      "B",
      "b1",
      "x1",
      "x2",
    ]);
    expect(applied(items, chapterStepped(items, "B", "down"))).toEqual([
      "A",
      "x1",
      "x2",
      "B",
      "b1",
    ]);
  });

  it("does nothing at either end, or above Clip Mockups no Chapter holds", () => {
    const items = timeline("m0", "A", "a1", "B", "b1");
    expect(chapterStepped(items, "A", "up")).toBeNull();
    expect(chapterStepped(items, "B", "down")).toBeNull();
  });
});

describe("chapterMovedBefore", () => {
  it("lands past the Clip Mockups that open the anchor's place", () => {
    const items = timeline("A", "a1", "B", "b1", "b2", "C");
    expect(applied(items, chapterMovedBefore(items, "A", "b1"))).toEqual([
      "B",
      "b1",
      "b2",
      "A",
      "a1",
      "C",
    ]);
  });

  it("lands right before a Chapter or Clip anchor, and at the end for null", () => {
    const items = timeline("A", "a1", "B", "b1", "x1");
    expect(applied(items, chapterMovedBefore(items, "B", "A"))).toEqual([
      "B",
      "b1",
      "A",
      "a1",
      "x1",
    ]);
    expect(applied(items, chapterMovedBefore(items, "A", null))).toEqual([
      "B",
      "b1",
      "x1",
      "A",
      "a1",
    ]);
  });

  it("answers null for an anchor not on the timeline", () => {
    const items = timeline("A", "a1");
    expect(chapterMovedBefore(items, "A", "nope")).toBeNull();
  });
});
