import { describe, expect, it } from "vitest";
import { generateChangelog } from "./changelog-service";
import { now } from "@/packages/clock";

type CommitWithStructure = Parameters<typeof generateChangelog>[0][number];
type Video =
  CommitWithStructure["sections"][number]["lessons"][number]["videos"][number];

function makeVersion(
  id: string,
  name: string,
  sections: CommitWithStructure["sections"]
): CommitWithStructure {
  return {
    id,
    name,
    description: "",
    commitState: name === "" ? "draft" : "published",
    createdAt: now(),
    sections,
  };
}

function makeSection(
  id: string,
  path: string,
  lineageId: string,
  lessons: CommitWithStructure["sections"][number]["lessons"]
): CommitWithStructure["sections"][number] {
  return { id, lineageId, path, lessons };
}

function makeVideo(title: string, transcript: Video["transcript"]): Video {
  return { id: `video-${title}`, lineageId: title, title, transcript };
}

describe("changelog Chapter changes", () => {
  it("treats a Chapter rename as a first-class video update", () => {
    const prevVersion = makeVersion("v1", "v1.0", [
      makeSection("s1", "01-intro", "intro", [
        {
          id: "l1",
          path: "01.01-welcome",
          lineageId: "welcome",
          authoringStatus: "done",
          videos: [
            makeVideo("Problem", [
              { type: "section", name: "Old Section Name" },
              { type: "clip", text: "Hello there." },
            ]),
          ],
        },
      ]),
    ]);

    const currentVersion = makeVersion("v2", "v2.0", [
      makeSection("s2", "01-intro", "intro", [
        {
          id: "l2",
          path: "01.01-welcome",
          lineageId: "welcome",
          authoringStatus: "done",
          videos: [
            makeVideo("Problem", [
              { type: "section", name: "New Section Name" },
              { type: "clip", text: "Hello there." },
            ]),
          ],
        },
      ]),
    ]);

    const changelog = generateChangelog([currentVersion, prevVersion]);

    expect(changelog).toContain("- ## Old Section Name");
    expect(changelog).toContain("+ ## New Section Name");
    expect(changelog).toContain("Updated");
  });
});
