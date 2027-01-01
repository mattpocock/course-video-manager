import { describe, expect, it } from "vitest";
import { lessonPriority } from "./lesson-priority.js";

describe("lessonPriority", () => {
  it("keeps the hand-set priority of a Lesson with no Learning Goals", () => {
    expect(lessonPriority({ priority: 3, learningGoals: [] })).toEqual({
      priority: 3,
      priorityFromGoals: false,
    });
  });

  it("takes the priority of its most important goal, P1 over P3", () => {
    expect(
      lessonPriority({
        priority: 3,
        learningGoals: [{ priority: 2 }, { priority: 1 }, { priority: 3 }],
      })
    ).toEqual({ priority: 1, priorityFromGoals: true });
  });

  it("ignores the hand-set priority once the Lesson has goals, even a more important one", () => {
    expect(
      lessonPriority({ priority: 1, learningGoals: [{ priority: 3 }] })
    ).toEqual({ priority: 3, priorityFromGoals: true });
  });
});
