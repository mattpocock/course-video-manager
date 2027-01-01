import { describe, expect, it } from "vitest";
import { generateChangelog } from "./changelog-service";
import type { CommitWithStructure } from "./changelog-detection";
import { now } from "@/packages/clock";

const commit = (
  name: string,
  commitState: CommitWithStructure["commitState"]
): CommitWithStructure => ({
  id: `${name.padEnd(7, "0")}-4000-8000`,
  message: name,
  commitState,
  createdAt: now(),
  sections: [],
});

describe("the changelog's Commits", () => {
  const changelog = generateChangelog([
    commit("", "draft"),
    commit("v4", "publishing"),
    commit("v3", "publish_failed"),
    commit("v2", "committed"),
    commit("v1", "published"),
  ]);

  it("lists every Commit newest first, by its summary and short id, with its Publish Status", () => {
    const headings = changelog
      .split("\n")
      .filter((line) => line.startsWith("## v") || line.startsWith("*Publish"));
    expect(headings).toEqual([
      "## v4 (v400000)",
      "*Publish Status: Publish in progress*",
      "## v3 (v300000)",
      "*Publish Status: last Publish failed*",
      "## v2 (v200000)",
      "*Publish Status: never Published*",
      "## v1 (v100000)",
      "*Publish Status: Published*",
    ]);
  });

  it("diffs each Commit against its parent, and the first Commit says so", () => {
    expect(changelog.split("No significant changes.").length - 1).toBe(3);
    expect(changelog.split("First Commit.").length - 1).toBe(1);
  });
});
