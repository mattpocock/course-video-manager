import { describe, it, expect } from "vitest";
import { getChapterPlanSection } from "./chapter-plan-instructions";

describe("getChapterPlanSection", () => {
  it("is empty for a whitespace-only plan", () => {
    expect(getChapterPlanSection("  \n ")).toBe("");
  });

  it("wraps the plan in a chapter-plan block", () => {
    expect(getChapterPlanSection("1. Intro")).toContain(
      "<chapter-plan>\n1. Intro\n</chapter-plan>"
    );
  });
});
