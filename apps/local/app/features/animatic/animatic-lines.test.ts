import { describe, expect, it } from "vitest";
import { buildAnimaticLines } from "./animatic-lines";

const mockup = (id: string, chapterId: string | null) => ({
  id,
  line: `Line ${id}.`,
  chapterId,
});

const chapter = (id: string, name: string) => ({ id, name });

describe("buildAnimaticLines", () => {
  it("lists each Chapter, then the Clip Mockups inside it", () => {
    const lines = buildAnimaticLines({
      clipMockups: [mockup("a", "ch1"), mockup("b", "ch1"), mockup("c", "ch2")],
      chapters: [chapter("ch1", "First"), chapter("ch2", "Second")],
      comments: [],
    });

    expect(lines).toEqual([
      { type: "chapter", id: "ch1", name: "First", comments: [] },
      {
        type: "clip-mockup",
        id: "a",
        line: "Line a.",
        comments: [],
        position: 1,
      },
      {
        type: "clip-mockup",
        id: "b",
        line: "Line b.",
        comments: [],
        position: 2,
      },
      { type: "chapter", id: "ch2", name: "Second", comments: [] },
      {
        type: "clip-mockup",
        id: "c",
        line: "Line c.",
        comments: [],
        position: 3,
      },
    ]);
  });

  it("numbers Clip Mockups across the Video, so an empty Chapter never shifts a position", () => {
    const lines = buildAnimaticLines({
      clipMockups: [mockup("a", "ch"), mockup("b", "last")],
      chapters: [
        chapter("ch", "Only"),
        chapter("empty", "Empty"),
        chapter("last", "Last"),
      ],
      comments: [],
    });

    expect(
      lines.map((l) => (l.type === "chapter" ? l.name : l.position))
    ).toEqual(["Only", 1, "Empty", "Last", 2]);
  });

  it("puts a Clip Mockup with no Chapter first", () => {
    const lines = buildAnimaticLines({
      clipMockups: [mockup("orphan", null), mockup("a", "ch")],
      chapters: [chapter("ch", "Setup")],
      comments: [],
    });

    expect(lines.map((l) => l.id)).toEqual(["orphan", "ch", "a"]);
  });

  it("is empty for Chapters with no Clip Mockup, so the tab hides", () => {
    expect(
      buildAnimaticLines({
        clipMockups: [],
        chapters: [chapter("ch", "Empty")],
        comments: [],
      })
    ).toEqual([]);
  });

  it("hangs each comment under its own Clip Mockup or Chapter, in order", () => {
    const lines = buildAnimaticLines({
      clipMockups: [mockup("a", "ch"), mockup("b", "ch")],
      chapters: [chapter("ch", "Setup")],
      comments: [
        { clipMockupId: "b", chapterId: null, body: "first on b" },
        { clipMockupId: null, chapterId: "ch", body: "on setup" },
        { clipMockupId: "b", chapterId: null, body: "second on b" },
      ],
    });

    expect(lines.map((l) => [l.id, l.comments])).toEqual([
      ["ch", ["on setup"]],
      ["a", []],
      ["b", ["first on b", "second on b"]],
    ]);
  });
});
