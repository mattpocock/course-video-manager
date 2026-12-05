import { describe, expect, it } from "vitest";
import { generateChangelog } from "./changelog-service";
import type { CommitWithStructure } from "./changelog-detection";
import { now } from "@/packages/clock";

const commit = (
  name: string,
  commitState: CommitWithStructure["commitState"]
): CommitWithStructure => ({
  id: name,
  name,
  description: "",
  commitState,
  createdAt: now(),
  sections: [],
});

describe("the changelog's Commits", () => {
  const changelog = generateChangelog([
    commit("", "draft"),
    commit("v4", "pending"),
    commit("v3", "publish_failed"),
    commit("v2", "committed"),
    commit("v1", "published"),
  ]);

  it("lists every Commit newest first, with its Publish Status", () => {
    const headings = changelog
      .split("\n")
      .filter((line) => line.startsWith("## v") || line.startsWith("*Publish"));
    expect(headings).toEqual([
      "## v4",
      "*Publish Status: Publish in progress*",
      "## v3",
      "*Publish Status: last Publish failed*",
      "## v2",
      "*Publish Status: never Published*",
      "## v1",
      "*Publish Status: Published*",
    ]);
  });

  it("diffs each Commit against its parent, and the first is the initial version", () => {
    expect(changelog.split("No significant changes.").length - 1).toBe(3);
    expect(changelog.split("Initial version.").length - 1).toBe(1);
  });
});
