import { describe, expect, it } from "vitest";
import {
  decideRevertAction,
  type RevertAction,
  type RevertActionInput,
} from "./revert-action";

const decide = (overrides: Partial<RevertActionInput> = {}) =>
  decideRevertAction({
    target: { headId: "c2", headName: "v2", parentName: "v1" },
    draftHasChanges: false,
    publishInProgress: false,
    publishRunning: false,
    reverting: false,
    ...overrides,
  });

const shown = (action: RevertAction) => {
  if (action.kind !== "shown") throw new Error("expected the button");
  return action;
};

describe("the publish page's Revert button", () => {
  it("offers to Revert the head Commit", () => {
    expect(decide()).toEqual({
      kind: "shown",
      label: "Revert v2…",
      enabled: true,
      blocked: null,
    });
  });

  it("is hidden when the head has no parent, or there is no head", () => {
    expect(decide({ target: null })).toEqual({ kind: "hidden" });
  });

  it("says why it waits while the Draft has uncommitted changes", () => {
    const action = shown(decide({ draftHasChanges: true }));
    expect(action.enabled).toBe(false);
    expect(action.blocked).toContain("uncommitted changes");
  });

  it.each([{ publishInProgress: true }, { publishRunning: true }])(
    "waits while a Publish is in progress: %j",
    (overrides) => {
      const action = shown(decide(overrides));
      expect(action.enabled).toBe(false);
      expect(action.blocked).toContain("Publish is in progress");
    }
  );

  it("reads Reverting… while its Revert is under way", () => {
    expect(decide({ reverting: true })).toMatchObject({
      label: "Reverting…",
      enabled: false,
    });
  });
});
