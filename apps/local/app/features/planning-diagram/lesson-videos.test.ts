import { describe, expect, it } from "vitest";
import { createLessonVideos } from "./lesson-videos";

describe("createLessonVideos", () => {
  it("adds a Video into its Lesson's list in title order, once", () => {
    const videos = createLessonVideos(
      {
        l1: [
          { id: "v1", title: "01-problem" },
          { id: "v3", title: "03-explainer" },
        ],
      },
      () => {}
    );

    videos.add("l1", { id: "v2", title: "02-solution" });
    videos.add("l1", { id: "v2", title: "02-solution" });
    videos.add("l2", { id: "v4", title: "Problem" });

    expect(videos.of("l1").map((v) => v.title)).toEqual([
      "01-problem",
      "02-solution",
      "03-explainer",
    ]);
    expect(videos.of("l2")).toEqual([{ id: "v4", title: "Problem" }]);
    expect(videos.of("unknown")).toEqual([]);
  });

  it("takes the database's lists whole on adopt", () => {
    const videos = createLessonVideos({}, () => {});
    videos.add("l1", { id: "v1", title: "Problem" });

    videos.adopt({ l1: [{ id: "v9", title: "Solution" }] });

    expect(videos.of("l1")).toEqual([{ id: "v9", title: "Solution" }]);
  });
});
