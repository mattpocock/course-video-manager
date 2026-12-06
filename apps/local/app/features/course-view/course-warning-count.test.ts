import { describe, expect, it } from "vitest";
import { countCourseWarnings } from "./course-warning-count";

describe("countCourseWarnings", () => {
  it("counts the Lesson and Video triangles the tree draws", () => {
    const count = countCourseWarnings([
      {
        lessons: [
          {
            lessonWarnings: [{ kind: "missingBody" }],
            videos: [
              { warnings: [{ kind: "duplicateQuizId" }] },
              { warnings: [{ kind: "missingBody" }] },
            ],
          },
        ],
      },
    ]);

    expect(count).toBe(3);
  });

  it("is zero for a Section whose tree is clean", () => {
    expect(
      countCourseWarnings([
        { lessons: [{ lessonWarnings: [], videos: [{ warnings: [] }] }] },
      ])
    ).toBe(0);
  });
});
