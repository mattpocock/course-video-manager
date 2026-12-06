import { describe, expect, it } from "vitest";
import {
  buildSectionSetupInstructions,
  setupInstructionsPreview,
  setupInstructionsVideoIds,
  type SectionForSetupInstructions,
} from "./section-setup-instructions-utils";

function makeSection(
  lessons: SectionForSetupInstructions["lessons"]
): SectionForSetupInstructions {
  return { lessons };
}

describe("buildSectionSetupInstructions", () => {
  it("preserves lesson and video order as given", () => {
    const result = buildSectionSetupInstructions(
      makeSection([
        {
          id: "l1",
          title: "First",
          path: "first",
          videos: [
            { id: "v1", title: "Intro", rev: 0, setupInstructions: "a" },
            { id: "v2", title: "Deep dive", rev: 0, setupInstructions: "b" },
          ],
        },
        {
          id: "l2",
          title: "Second",
          path: "second",
          videos: [{ id: "v3", title: "Wrap", rev: 0, setupInstructions: "c" }],
        },
      ])
    );

    expect(result.map((l) => l.lessonId)).toEqual(["l1", "l2"]);
    expect(result[0]?.videos.map((v) => v.videoId)).toEqual(["v1", "v2"]);
  });

  it("drops lessons with no videos", () => {
    const result = buildSectionSetupInstructions(
      makeSection([
        { id: "l1", title: "Empty", path: "empty", videos: [] },
        {
          id: "l2",
          title: "Has one",
          path: "has-one",
          videos: [{ id: "v1", title: "Only", rev: 0, setupInstructions: "x" }],
        },
      ])
    );

    expect(result.map((l) => l.lessonId)).toEqual(["l2"]);
  });

  it("normalises missing and null Setup Instructions to empty strings", () => {
    const result = buildSectionSetupInstructions(
      makeSection([
        {
          id: "l1",
          title: "Mixed",
          path: "mixed",
          videos: [
            { id: "v1", title: "Null", rev: 0, setupInstructions: null },
            { id: "v2", title: "Absent", rev: 0 },
            {
              id: "v3",
              title: "Present",
              rev: 0,
              setupInstructions: "- [ ] Mic on",
            },
          ],
        },
      ])
    );

    expect(result[0]?.videos.map((v) => v.setupInstructions)).toEqual([
      "",
      "",
      "- [ ] Mic on",
    ]);
  });

  it("yields an empty document when no lesson has any videos", () => {
    const result = buildSectionSetupInstructions(
      makeSection([
        { id: "l1", title: "Empty one", path: "empty-one", videos: [] },
        { id: "l2", title: "Empty two", path: "empty-two", videos: [] },
      ])
    );

    expect(result).toEqual([]);
  });

  it("falls back to the lesson path when the title is null or empty", () => {
    const result = buildSectionSetupInstructions(
      makeSection([
        {
          id: "l1",
          title: null,
          path: "the-path",
          videos: [{ id: "v1", title: "V", rev: 0, setupInstructions: "s" }],
        },
      ])
    );

    expect(result[0]?.heading).toBe("the-path");
  });
});

describe("setupInstructionsVideoIds", () => {
  it("lists every video in document order, across lessons", () => {
    const document = buildSectionSetupInstructions(
      makeSection([
        {
          id: "l1",
          title: "First",
          path: "first",
          videos: [
            { id: "v1", title: "Intro", rev: 0 },
            { id: "v2", title: "Deep dive", rev: 0 },
          ],
        },
        {
          id: "l2",
          title: "Second",
          path: "second",
          videos: [{ id: "v3", title: "Wrap", rev: 0 }],
        },
      ])
    );

    expect(setupInstructionsVideoIds(document)).toEqual(["v1", "v2", "v3"]);
  });

  it("is empty for an empty document", () => {
    expect(setupInstructionsVideoIds([])).toEqual([]);
  });
});

describe("setupInstructionsPreview", () => {
  it("summarises folded Setup Instructions with their first line", () => {
    expect(setupInstructionsPreview("- [ ] Mic on\n- [ ] Close Slack")).toBe(
      "- [ ] Mic on"
    );
  });

  it("skips leading blank lines", () => {
    expect(setupInstructionsPreview("\n\n   \n- [ ] Mic on")).toBe(
      "- [ ] Mic on"
    );
  });

  it("collapses runs of whitespace inside the line", () => {
    expect(setupInstructionsPreview("- [ ]\t\tOpen   the repo")).toBe(
      "- [ ] Open the repo"
    );
  });

  it("shows a long first line whole, never cut short", () => {
    const long = `- [ ] ${"word ".repeat(60).trim()}`;
    expect(setupInstructionsPreview(long)).toBe(long);
  });

  it("has nothing to show when they are blank", () => {
    expect(setupInstructionsPreview("")).toBe(null);
    expect(setupInstructionsPreview("   \n\t\n")).toBe(null);
  });
});
