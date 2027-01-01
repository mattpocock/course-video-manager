import { describe, expect, it } from "vitest";
import { generateReleasePreview } from "./changelog-service";
import type { CommitWithStructure } from "./changelog-detection";
import { now } from "@/packages/clock";

type Section = CommitWithStructure["sections"][number];
type Lesson = Section["lessons"][number];

const lesson = (
  copy: string,
  lineageId: string,
  path: string,
  clipText: string,
  authoringStatus: Lesson["authoringStatus"] = "done",
  videoTitle = "Problem"
): Lesson => ({
  id: `${copy}-${lineageId}`,
  lineageId,
  path,
  authoringStatus,
  videos: [
    {
      id: `${copy}-${lineageId}-video`,
      lineageId: `${lineageId}-video`,
      title: videoTitle,
      transcript: [{ type: "clip", text: clipText }],
    },
  ],
});

const section = (
  copy: string,
  lineageId: string,
  path: string,
  lessons: Lesson[]
): Section => ({ id: `${copy}-${lineageId}`, lineageId, path, lessons });

const commit = (
  name: string,
  sections: Section[],
  commitState: CommitWithStructure["commitState"] = "committed"
): CommitWithStructure => ({
  id: `${name.padEnd(7, "0")}-4000-8000`,
  message: name,
  commitState,
  createdAt: now(),
  sections,
});

const count = (haystack: string, needle: string) =>
  haystack.split(needle).length - 1;

describe("diffing two non-adjacent Commits by Lineage", () => {
  const v1 = commit(
    "v1",
    [
      section("v1", "intro", "01-intro", [
        lesson("v1", "welcome", "01.01-welcome", "Hello"),
        lesson("v1", "setup", "01.02-setup", "Install it"),
        lesson("v1", "legacy", "01.03-legacy", "Old stuff"),
      ]),
      section("v1", "basics", "02-basics", [
        lesson("v1", "types", "02.01-types", "Types"),
      ]),
    ],
    "published"
  );
  const v2 = commit("v2", [
    section("v2", "intro", "01-intro", [
      lesson("v2", "welcome", "01.01-hello-world", "Hello"),
      lesson("v2", "legacy", "01.02-legacy", "Old stuff"),
    ]),
    section("v2", "basics", "02-basics", [
      lesson("v2", "setup", "02.01-setup", "Install it"),
      lesson("v2", "types", "02.02-types", "Types"),
    ]),
  ]);
  const v3 = commit("v3", [
    section("v3", "intro", "01-intro", [
      lesson("v3", "welcome", "01.01-hello-world", "Hello"),
    ]),
    section("v3", "basics", "02-basics", [
      lesson("v3", "setup", "02.01-setup", "Install it"),
      lesson("v3", "types", "02.02-types", "Types", "todo"),
    ]),
  ]);

  const preview = generateReleasePreview(v3, v1);

  it("reports the rename once, in Renamed", () => {
    expect(preview).toContain("`01.01-welcome` → `01.01-hello-world`");
    expect(count(preview, "hello-world")).toBe(1);
  });

  it("reports the move between Sections once, not as a delete and a new Lesson", () => {
    expect(preview).toContain(
      "`01-intro/01.02-setup` → `02-basics/02.01-setup`"
    );
    expect(count(preview, "setup`")).toBe(2);
    expect(preview).not.toContain("#### New Lessons");
  });

  it("reports the archived Lesson once, in Deleted", () => {
    expect(preview).toContain("#### Deleted");
    expect(count(preview, "legacy")).toBe(1);
  });

  it("reports the status flip once, in Marked TODO", () => {
    expect(preview).toContain("#### Marked TODO\n\n- `02.02-types`");
    expect(count(preview, "types")).toBe(1);
  });

  it("holds only v3's own changes when diffed against its parent", () => {
    const adjacent = generateReleasePreview(v3, v2);
    expect(adjacent).not.toContain("#### Renamed");
    expect(adjacent).toContain("#### Deleted");
    expect(adjacent).toContain("#### Marked TODO");
  });

  it("names the live Commit it compares with, by its summary and short id", () => {
    expect(preview).toContain("## v3 (v300000)");
    expect(preview).toContain("Compared with v1 (v100000), the live Commit.");
  });

  it("is the first release when nothing is live", () => {
    expect(generateReleasePreview(v3, null)).toContain(
      "Nothing is live yet: this is the first release."
    );
  });
});

describe("Videos matched by Lineage", () => {
  it("reports a Video retitled and re-cut as one update, under its new title", () => {
    const before = commit("v1", [
      section("v1", "intro", "01-intro", [
        lesson("v1", "welcome", "01.01-welcome", "Hello"),
      ]),
    ]);
    const retitled = lesson(
      "v2",
      "welcome",
      "01.01-welcome",
      "Hello there",
      "done",
      "Solution"
    );
    const after = commit("v2", [
      section("v2", "intro", "01-intro", [retitled]),
    ]);

    const preview = generateReleasePreview(after, before);

    expect(preview).toContain("`Solution` — updated");
    expect(preview).not.toContain("new video");
    expect(preview).not.toContain("— deleted");
  });
});
