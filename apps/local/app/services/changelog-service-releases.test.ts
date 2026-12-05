import { describe, expect, it } from "vitest";
import { generateChangelog } from "./changelog-service";
import type { VersionWithStructure } from "./changelog-detection";
import { now } from "@/packages/clock";

const commit = (name: string, commitState: string): VersionWithStructure => ({
  id: name,
  name,
  description: "",
  commitState,
  createdAt: now(),
  sections: [],
});

describe("the changelog's releases", () => {
  it("leaves out a Commit whose Publish failed: it was never released", () => {
    const changelog = generateChangelog([
      commit("v2.0-failed", "publish_failed"),
      commit("v1.0", "published"),
    ]);
    expect(changelog).toContain("v1.0");
    expect(changelog).not.toContain("v2.0-failed");
  });
});
