import { describe, expect, it } from "vitest";
import { decideCommitAction, type CommitActionInput } from "./commit-action";

const input = (overrides: Partial<CommitActionInput> = {}) =>
  decideCommitAction({
    name: "before the reorder",
    committing: false,
    publishRunning: false,
    ...overrides,
  });

describe("the publish page's Commit button", () => {
  it("Commits the Draft under the name typed", () => {
    expect(input()).toEqual({ label: "Commit", enabled: true });
  });

  it("needs a name", () => {
    expect(input({ name: "   " })).toEqual({
      label: "Commit",
      enabled: false,
    });
  });

  it("reads Committing… while its Commit is under way", () => {
    expect(input({ committing: true })).toEqual({
      label: "Committing…",
      enabled: false,
    });
  });

  it("waits while a Publish runs, which Commits the Draft itself", () => {
    expect(input({ publishRunning: true })).toEqual({
      label: "Commit",
      enabled: false,
    });
  });
});
