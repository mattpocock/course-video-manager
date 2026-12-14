import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, it } from "vitest";
import type { FrontendId, TimelineItem } from "./clip-state-reducer";
import { editorDeepLinkCandidates } from "./deep-link-candidates";

const frontendId = (s: string): FrontendId => fromPartial(s);

const mockup = (key: string, dbId: string, shouldArchive?: boolean) =>
  fromPartial<TimelineItem>({
    type: "clip-mockup",
    frontendId: frontendId(key),
    clipMockupId: dbId,
    shouldArchive,
  });

const chapter = (key: string, dbId: string) =>
  fromPartial<TimelineItem>({
    type: "chapter-on-database",
    frontendId: frontendId(key),
    databaseId: dbId,
  });

const clip = (key: string, dbId: string) =>
  fromPartial<TimelineItem>({
    type: "on-database",
    frontendId: frontendId(key),
    databaseId: dbId,
  });

const NO_COMMENTS = new Map<string, readonly { id: string }[]>();

describe("editorDeepLinkCandidates", () => {
  it("names a Clip Mockup by its database id, selected by its frontend id", () => {
    expect(editorDeepLinkCandidates([mockup("f1", "m1")], NO_COMMENTS)).toEqual(
      [
        {
          type: "clip-mockup",
          id: "m1",
          key: "f1",
          anchor: "m1",
          archived: false,
        },
      ]
    );
  });

  it("says a Clip Mockup on its way to the archive is archived", () => {
    expect(
      editorDeepLinkCandidates([mockup("f1", "m1", true)], NO_COMMENTS)
    ).toMatchObject([{ type: "clip-mockup", archived: true }]);
  });

  it("focuses the Clip Mockup or Chapter a Comment was left on", () => {
    const comments = new Map([
      ["m1", [{ id: "cm1" }, { id: "cm2" }]],
      ["ch1", [{ id: "cm3" }]],
    ]);
    const candidates = editorDeepLinkCandidates(
      [chapter("fc", "ch1"), mockup("fm", "m1")],
      comments
    );
    expect(candidates.filter((c) => c.type === "clip-mockup-comment")).toEqual([
      { type: "clip-mockup-comment", id: "cm3", key: "fc", anchor: "ch1" },
      { type: "clip-mockup-comment", id: "cm1", key: "fm", anchor: "m1" },
      { type: "clip-mockup-comment", id: "cm2", key: "fm", anchor: "m1" },
    ]);
  });

  it("offers no Comment whose Clip Mockup is not on the timeline", () => {
    const comments = new Map([["gone", [{ id: "cm1" }]]]);
    expect(
      editorDeepLinkCandidates([clip("fk", "k1")], comments).map((c) => c.type)
    ).toEqual(["clip"]);
  });
});
