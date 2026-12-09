import { describe, it, expect } from "vitest";
import { formatChapterPlanContext } from "./format-chapter-plan-context";

describe("formatChapterPlanContext", () => {
  it("is empty when the Video has no Chapters", () => {
    expect(formatChapterPlanContext([])).toBe("");
  });

  it("lists the Chapters in order, each with the Learning Goals it serves", () => {
    const result = formatChapterPlanContext([
      { name: "What is a pipe", learningGoals: ["Read a pipe", "Write one"] },
      { name: "Try it yourself", learningGoals: [] },
    ]);
    expect(result).toBe(
      [
        "1. What is a pipe",
        "   Serves: Read a pipe",
        "   Serves: Write one",
        "2. Try it yourself",
      ].join("\n")
    );
  });
});
