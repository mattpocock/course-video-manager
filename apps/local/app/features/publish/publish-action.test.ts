import { describe, expect, it } from "vitest";
import {
  decideHeadPublishAction,
  decidePublishAction,
  describePublishStatus,
  type HeadPublishActionInput,
  type PublishActionInput,
} from "./publish-action";

const input = (overrides: Partial<PublishActionInput> = {}) =>
  decidePublishAction({
    publishInProgress: false,
    hasBlockers: false,
    hasVersionDescription: true,
    autofillRunning: false,
    publishRunning: false,
    ...overrides,
  });

describe("the publish page's Publish button", () => {
  it("is hidden while a Publish is left in progress", () => {
    expect(input({ publishInProgress: true })).toEqual({ kind: "hidden" });
  });

  it("publishes when nothing the Autofill leaves behind blocks it", () => {
    expect(input()).toEqual({
      kind: "publish",
      label: "Commit and Publish",
      enabled: true,
    });
  });

  it("is disabled when blockers the Autofill cannot clear remain", () => {
    expect(input({ hasBlockers: true })).toEqual({
      kind: "publish",
      label: "Commit and Publish",
      enabled: false,
    });
  });

  it("refuses a Publish with no version description", () => {
    expect(input({ hasVersionDescription: false })).toEqual({
      kind: "publish",
      label: "Commit and Publish",
      enabled: false,
    });
  });

  it("reads Filling… while the hidden Autofill runs, then Publishing…", () => {
    // The Publish is queued behind the Autofill, so both are live at first.
    expect(input({ autofillRunning: true, publishRunning: true })).toEqual({
      kind: "publish",
      label: "Filling…",
      enabled: false,
    });
    expect(input({ publishRunning: true })).toEqual({
      kind: "publish",
      label: "Publishing…",
      enabled: false,
    });
  });
});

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
        "This Commit has 2 course warnings. Fix them in the Draft, then Commit and Publish.",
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
        "A Video in this Commit still has active Clip Mockups: intro/welcome/Problem. Clear Animatic in the Draft, then Commit and Publish.",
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
        "Videos in this Commit still have active Clip Mockups: a/b/One, a/b/Two. Clear Animatic in the Draft, then Commit and Publish.",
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
