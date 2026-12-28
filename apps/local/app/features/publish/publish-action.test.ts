import { describe, expect, it } from "vitest";
import {
  decideHeadPublishAction,
  describePublishStatus,
  type HeadPublishActionInput,
} from "./publish-action";

const head = (overrides: Partial<HeadPublishActionInput> = {}) =>
  decideHeadPublishAction({
    head: { name: "v1.2.0", lintCount: 0, activeClipMockupVideos: [] },
    publishInProgress: false,
    autofillRunning: false,
    publishRunning: false,
    ...overrides,
  });

describe("the publish page's Publish of the head Commit", () => {
  it("offers the head Commit by name", () => {
    expect(head()).toEqual({
      kind: "publish-head",
      label: "Publish v1.2.0",
      enabled: true,
      blocked: null,
    });
  });

  it("is absent before the Course's first Commit", () => {
    expect(head({ head: null })).toEqual({ kind: "hidden" });
  });

  it("is hidden while a Publish is left in progress", () => {
    expect(head({ publishInProgress: true })).toEqual({ kind: "hidden" });
  });

  it("is held, saying why, while the head Commit is not lint-clean", () => {
    expect(
      head({
        head: { name: "v1.2.0", lintCount: 2, activeClipMockupVideos: [] },
      })
    ).toEqual({
      kind: "publish-head",
      label: "Publish v1.2.0",
      enabled: false,
      blocked:
        "This Commit has 2 course warnings. Fix them on a Branch and merge its Change Request.",
    });
  });

  it("is held, naming each Video in the head Commit that still has active Clip Mockups", () => {
    expect(
      head({
        head: {
          name: "v1.2.0",
          lintCount: 0,
          activeClipMockupVideos: [{ title: "intro/welcome/Problem" }],
        },
      })
    ).toEqual({
      kind: "publish-head",
      label: "Publish v1.2.0",
      enabled: false,
      blocked:
        "A Video in this Commit still has active Clip Mockups: intro/welcome/Problem. Clear Animatic on a Branch and merge its Change Request.",
    });
    expect(
      head({
        head: {
          name: "v1.2.0",
          lintCount: 0,
          activeClipMockupVideos: [{ title: "a/b/One" }, { title: "a/b/Two" }],
        },
      })
    ).toMatchObject({
      blocked:
        "Videos in this Commit still have active Clip Mockups: a/b/One, a/b/Two. Clear Animatic on a Branch and merge its Change Request.",
    });
  });

  it("is held while a Publish or its Autofill runs", () => {
    expect(head({ publishRunning: true })).toMatchObject({ enabled: false });
    expect(head({ autofillRunning: true })).toMatchObject({ enabled: false });
  });
});

describe("the head Commit's Publish Status, as the panel says it", () => {
  it.each([
    ["none", "never Published"],
    ["in_progress", "Publish in progress"],
    ["landed", "Published"],
    ["failed", "last Publish failed: Publish it again"],
  ] as const)("%s reads %s", (status, words) => {
    expect(describePublishStatus(status)).toBe(words);
  });
});
