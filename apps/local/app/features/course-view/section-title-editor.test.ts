import { describe, it, expect } from "vitest";
import { buildSectionRenameEvent } from "./section-title-editor";

describe("buildSectionRenameEvent", () => {
  it("1. stores the title verbatim, with the Rev the tab saw, when the title changes", () => {
    const result = buildSectionRenameEvent({
      value: "new section title",
      sectionTitle: "Old Title",
      sectionId: "abc",
      sectionRev: 4,
    });
    expect(result).toEqual({
      type: "update-section-name",
      sectionId: "abc",
      expectedRev: 4,
      title: "new section title",
    });
  });

  it("2. returns null when trimmed value equals current title (no-op)", () => {
    const result = buildSectionRenameEvent({
      value: "  Before We Start  ",
      sectionTitle: "Before We Start",
      sectionId: "abc",
      sectionRev: 4,
    });
    expect(result).toBeNull();
  });

  it("3. returns null for empty input", () => {
    const result = buildSectionRenameEvent({
      value: "   ",
      sectionTitle: "Old Title",
      sectionId: "abc",
      sectionRev: 4,
    });
    expect(result).toBeNull();
  });

  it("4. preserves the user's exact casing and returns event when title differs", () => {
    const result = buildSectionRenameEvent({
      value: "gRPC in Practice",
      sectionTitle: "Old Title",
      sectionId: "section-1",
      sectionRev: 4,
    });
    expect(result).toEqual({
      type: "update-section-name",
      sectionId: "section-1",
      expectedRev: 4,
      title: "gRPC in Practice",
    });
  });
});
