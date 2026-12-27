import type { DragEndEvent } from "@dnd-kit/core";
import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, it } from "vitest";
import {
  computeBulkReorderIds,
  computeReorderIds,
  resolveLessonDrop,
} from "../index";
function makeDragEndEvent(
  activeId: string,
  overId: string,
  opts: {
    activeRect?: { top: number; height: number };
    overRect?: { top: number; height: number };
  } = {}
): DragEndEvent {
  return fromPartial<DragEndEvent>({
    active: {
      id: activeId,
      data: { current: undefined },
      rect: {
        current: {
          initial: null,
          translated: opts.activeRect
            ? { top: opts.activeRect.top, height: opts.activeRect.height }
            : null,
        },
      },
    },
    over: {
      id: overId,
      data: { current: undefined },
      rect: {
        left: 0,
        right: 0,
        top: opts.overRect?.top ?? 0,
        bottom: 0,
        width: 0,
        height: opts.overRect?.height ?? 0,
      },
    },
    collisions: null,
    delta: { x: 0, y: 0 },
  });
}

const dropSections = [
  { id: "s1", lessons: [{ id: "a" }, { id: "b" }, { id: "c" }] },
  { id: "s2", lessons: [{ id: "x" }, { id: "y" }] },
];

describe("resolveLessonDrop", () => {
  it("returns null when over is null", () => {
    const event = fromPartial<DragEndEvent>({
      active: { id: "a", rect: { current: { translated: null } } },
      over: null,
    });
    expect(resolveLessonDrop(event, dropSections)).toBeNull();
  });

  it("appends when dropping over a section container", () => {
    expect(
      resolveLessonDrop(makeDragEndEvent("a", "s2"), dropSections)
    ).toEqual({ targetSectionId: "s2", beforeLessonId: null });
  });

  it("inserts before the hovered lesson when dragged above its centre", () => {
    expect(resolveLessonDrop(makeDragEndEvent("a", "y"), dropSections)).toEqual(
      {
        targetSectionId: "s2",
        beforeLessonId: "y",
      }
    );
  });

  it("inserts after the hovered lesson when dragged below its centre", () => {
    const event = makeDragEndEvent("a", "x", {
      activeRect: { top: 100, height: 20 },
      overRect: { top: 0, height: 20 },
    });
    expect(resolveLessonDrop(event, dropSections)).toEqual({
      targetSectionId: "s2",
      beforeLessonId: "y",
    });
  });

  it("appends when dragged below the last lesson", () => {
    const event = makeDragEndEvent("a", "y", {
      activeRect: { top: 100, height: 20 },
      overRect: { top: 0, height: 20 },
    });
    expect(resolveLessonDrop(event, dropSections)).toEqual({
      targetSectionId: "s2",
      beforeLessonId: null,
    });
  });
});

describe("computeReorderIds", () => {
  const lessons = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("moves a lesson before an anchor", () => {
    expect(computeReorderIds(lessons, "c", "a")).toEqual(["c", "a", "b"]);
  });

  it("appends when beforeLessonId is null", () => {
    expect(computeReorderIds(lessons, "a", null)).toEqual(["b", "c", "a"]);
  });

  it("returns null when anchoring on itself", () => {
    expect(computeReorderIds(lessons, "a", "a")).toBeNull();
  });

  it("returns null when the order is unchanged", () => {
    expect(computeReorderIds(lessons, "a", "b")).toBeNull();
  });
});

describe("computeBulkReorderIds", () => {
  const lessons = [
    { id: "a" },
    { id: "b" },
    { id: "c" },
    { id: "d" },
    { id: "e" },
  ];

  it("collapses a non-contiguous selection to a contiguous block at the anchor", () => {
    expect(computeBulkReorderIds(lessons, new Set(["a", "c"]), "d")).toEqual([
      "b",
      "a",
      "c",
      "d",
      "e",
    ]);
  });

  it("preserves relative order of selected lessons", () => {
    expect(computeBulkReorderIds(lessons, new Set(["e", "b"]), "a")).toEqual([
      "b",
      "e",
      "a",
      "c",
      "d",
    ]);
  });

  it("appends when beforeLessonId is null", () => {
    expect(computeBulkReorderIds(lessons, new Set(["a", "c"]), null)).toEqual([
      "b",
      "d",
      "e",
      "a",
      "c",
    ]);
  });

  it("returns null when the order is unchanged (already contiguous at anchor)", () => {
    expect(computeBulkReorderIds(lessons, new Set(["b", "c"]), "d")).toBeNull();
  });

  it("returns null when appending an already-trailing selection", () => {
    expect(
      computeBulkReorderIds(lessons, new Set(["d", "e"]), null)
    ).toBeNull();
  });

  it("handles selection containing the anchor", () => {
    expect(
      computeBulkReorderIds(lessons, new Set(["a", "c", "d"]), "d")
    ).toEqual(["b", "a", "c", "d", "e"]);
  });

  it("returns null for a single selected lesson that stays in place", () => {
    expect(computeBulkReorderIds(lessons, new Set(["b"]), "c")).toBeNull();
  });

  it("works with a single selected lesson that moves", () => {
    expect(computeBulkReorderIds(lessons, new Set(["c"]), "a")).toEqual([
      "c",
      "a",
      "b",
      "d",
      "e",
    ]);
  });

  it("handles an anchor not in the lessons list (fallback to append)", () => {
    expect(
      computeBulkReorderIds(lessons, new Set(["a", "b"]), "unknown")
    ).toEqual(["c", "d", "e", "a", "b"]);
  });
});
