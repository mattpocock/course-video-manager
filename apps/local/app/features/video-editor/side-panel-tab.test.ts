import { describe, expect, it } from "vitest";
import { resolveSidePanelTab } from "./side-panel-tab";

describe("resolveSidePanelTab", () => {
  it("honours a persisted Reference tab that still exists", () => {
    expect(
      resolveSidePanelTab({
        persistedTab: "reference",
        hasReference: true,
        hasAnimatic: true,
      })
    ).toBe("reference");
  });

  it("falls back to Setup Instructions when the persisted tab no longer exists", () => {
    expect(
      resolveSidePanelTab({
        persistedTab: "reference",
        hasReference: false,
        hasAnimatic: true,
      })
    ).toBe("setup-instructions");
  });

  it("defaults to Setup Instructions even when a reference is selected", () => {
    expect(
      resolveSidePanelTab({
        persistedTab: null,
        hasReference: true,
        hasAnimatic: true,
      })
    ).toBe("setup-instructions");
  });

  it("honours a persisted Animatic tab while the video has Clip Mockups", () => {
    expect(
      resolveSidePanelTab({
        persistedTab: "animatic",
        hasReference: false,
        hasAnimatic: true,
      })
    ).toBe("animatic");
  });

  it("falls back to Setup Instructions when the Clip Mockups are gone", () => {
    expect(
      resolveSidePanelTab({
        persistedTab: "animatic",
        hasReference: false,
        hasAnimatic: false,
      })
    ).toBe("setup-instructions");
  });

  it("honours a remembered Suggestions tab on any Video, since it always exists", () => {
    expect(
      resolveSidePanelTab({
        persistedTab: "suggestions",
        hasReference: false,
        hasAnimatic: false,
      })
    ).toBe("suggestions");
  });
});
