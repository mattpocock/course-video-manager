import { describe, it, expect } from "vitest";
import {
  computeChapterWarnings,
  computeLearningGoalWarnings,
  planChapters,
  sectionHasUnfilmedVideo,
} from "./chapter-learning-goal-warnings";

describe("computeChapterWarnings (the Chapter Warning)", () => {
  it("warns on a Chapter of an unfilmed Video that serves no Learning Goal", () => {
    expect(
      computeChapterWarnings({ videoFilmed: false, learningGoalIds: [] })
    ).toEqual([{ kind: "noLearningGoal" }]);
  });

  it("does not warn once the Chapter serves a Learning Goal", () => {
    expect(
      computeChapterWarnings({ videoFilmed: false, learningGoalIds: ["g1"] })
    ).toEqual([]);
  });

  it("never warns on a Chapter of a filmed Video", () => {
    expect(
      computeChapterWarnings({ videoFilmed: true, learningGoalIds: [] })
    ).toEqual([]);
  });
});

describe("sectionHasUnfilmedVideo", () => {
  it("is true when any Video of the Section has no active Clips", () => {
    expect(sectionHasUnfilmedVideo([{ filmed: true }, { filmed: false }])).toBe(
      true
    );
  });

  it("is false when every Video is filmed, or there are none", () => {
    expect(sectionHasUnfilmedVideo([{ filmed: true }])).toBe(false);
    expect(sectionHasUnfilmedVideo([])).toBe(false);
  });
});

describe("computeLearningGoalWarnings (the Learning Goal Warning)", () => {
  it("warns on a goal no Chapter serves, in a Section with an unfilmed Video", () => {
    expect(
      computeLearningGoalWarnings({
        learningGoalId: "g1",
        sectionHasUnfilmedVideo: true,
        servers: [{ learningGoalIds: ["g2"] }],
      })
    ).toEqual([{ kind: "unserved" }]);
  });

  it("does not warn once any Chapter in the Section serves the goal", () => {
    expect(
      computeLearningGoalWarnings({
        learningGoalId: "g1",
        sectionHasUnfilmedVideo: true,
        servers: [{ learningGoalIds: ["g2"] }, { learningGoalIds: ["g1"] }],
      })
    ).toEqual([]);
  });

  it("never warns in a Section whose Videos are all filmed", () => {
    expect(
      computeLearningGoalWarnings({
        learningGoalId: "g1",
        sectionHasUnfilmedVideo: false,
        servers: [],
      })
    ).toEqual([]);
  });
});

describe("planChapters", () => {
  it("keeps only the Section's active goals, and warns on what is left", () => {
    const chapters = planChapters(
      {
        clips: [],
        chapters: [
          { id: "c1", name: "Intro", learningGoalIds: ["g1", "gone"] },
          { id: "c2", name: "Loop", learningGoalIds: ["gone"] },
        ],
      },
      new Set(["g1"])
    );
    expect(chapters).toEqual([
      { id: "c1", name: "Intro", learningGoalIds: ["g1"], warnings: [] },
      {
        id: "c2",
        name: "Loop",
        learningGoalIds: [],
        warnings: [{ kind: "noLearningGoal" }],
      },
    ]);
  });

  it("raises no Chapter Warning on a filmed Video", () => {
    const chapters = planChapters(
      {
        clips: [{}],
        chapters: [{ id: "c1", name: "Intro", learningGoalIds: [] }],
      },
      new Set()
    );
    expect(chapters.map((c) => c.warnings)).toEqual([[]]);
  });
});
