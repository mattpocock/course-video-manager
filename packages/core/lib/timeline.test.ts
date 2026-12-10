import { describe, it, expect } from "vitest";
import { mergeTimeline, timelineKeys } from "./timeline.js";

describe("mergeTimeline", () => {
  it("interleaves Clips and Chapters by their shared order key", () => {
    const items = mergeTimeline({
      clips: [
        { id: "c2", order: "a3" },
        { id: "c1", order: "a1" },
      ],
      chapters: [
        { id: "h2", order: "a2" },
        { id: "h1", order: "a0" },
      ],
    });

    expect(items.map((item) => [item.type, item.data.id])).toEqual([
      ["chapter", "h1"],
      ["clip", "c1"],
      ["chapter", "h2"],
      ["clip", "c2"],
    ]);
  });

  it('orders by byte, as COLLATE "C" does, so "Zz" comes before "a0"', () => {
    const items = mergeTimeline({
      clips: [{ id: "late", order: "a0" }],
      chapters: [{ id: "early", order: "Zz" }],
    });

    expect(items.map((item) => item.data.id)).toEqual(["early", "late"]);
  });

  it("puts the Clip first when a Clip and a Chapter share a key", () => {
    const items = mergeTimeline({
      clips: [{ id: "clip", order: "a0" }],
      chapters: [{ id: "chapter", order: "a0" }],
    });

    expect(items.map((item) => item.type)).toEqual(["clip", "chapter"]);
  });

  it("carries each row whole, so readers keep their own fields", () => {
    const [item] = mergeTimeline({
      clips: [{ order: "a0", text: "hello" }],
      chapters: [],
    });

    expect(item).toEqual({
      type: "clip",
      order: "a0",
      data: { order: "a0", text: "hello" },
    });
  });
});

describe("timelineKeys", () => {
  it("projects each item to its kind, id and order", () => {
    const keys = timelineKeys(
      mergeTimeline({
        clips: [{ id: "c1", order: "a1", text: "x" }],
        chapters: [{ id: "h1", order: "a0", name: "Intro" }],
      })
    );

    expect(keys).toEqual([
      { type: "chapter", id: "h1", order: "a0" },
      { type: "clip", id: "c1", order: "a1" },
    ]);
  });
});
