import { describe, expect, it } from "vitest";
import {
  commitMessage,
  commitMessageBody,
  commitMessageSummary,
} from "./commit-message.js";

describe("a Commit Message", () => {
  it("is its summary line, then a blank line and the body when there is one", () => {
    expect(commitMessage("Tighten the intro", "")).toBe("Tighten the intro");
    expect(commitMessage(" Tighten the intro ", "Cut it to one Video.\n")).toBe(
      "Tighten the intro\n\nCut it to one Video."
    );
  });

  it("reads its first line as the summary and the rest as the body", () => {
    const message =
      "Tighten the intro\n\nCut it to one Video.\nAnd split setup.";
    expect(commitMessageSummary(message)).toBe("Tighten the intro");
    expect(commitMessageBody(message)).toBe(
      "Cut it to one Video.\nAnd split setup."
    );
  });

  it("has no body with one line, and takes a body with no blank line before it", () => {
    expect(commitMessageSummary("  v1.0.0  ")).toBe("v1.0.0");
    expect(commitMessageBody("v1.0.0")).toBe("");
    expect(commitMessageBody("Fix typos\nin Generics")).toBe("in Generics");
    expect(commitMessageSummary("\r\nFix typos\r\nin Generics")).toBe(
      "Fix typos"
    );
  });
});
