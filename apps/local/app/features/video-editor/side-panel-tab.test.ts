import { describe, expect, it } from "vitest";
import { SIDE_PANEL_TABS, resolveSidePanelTab } from "./side-panel-tab";

describe("resolveSidePanelTab", () => {
  it("honours a persisted Reference tab that still exists", () => {
    expect(
      resolveSidePanelTab({
        persistedTab: "reference",
        hasReference: true,
      })
    ).toBe("reference");
  });

  it("falls back to Suggestions when the persisted tab no longer exists", () => {
    expect(
      resolveSidePanelTab({
        persistedTab: "reference",
        hasReference: false,
      })
    ).toBe("suggestions");
  });

  it("opens on Suggestions by default, even when a reference is selected", () => {
    expect(
      resolveSidePanelTab({
        persistedTab: null,
        hasReference: true,
      })
    ).toBe("suggestions");
  });

  it("honours a remembered Suggestions tab on any Video, since it always exists", () => {
    expect(
      resolveSidePanelTab({
        persistedTab: "suggestions",
        hasReference: false,
      })
    ).toBe("suggestions");
  });

  it("honours a remembered Setup Instructions tab", () => {
    expect(
      resolveSidePanelTab({
        persistedTab: "setup-instructions",
        hasReference: false,
      })
    ).toBe("setup-instructions");
  });

  it("has no Animatic tab: the Animatic is watched on the timeline", () => {
    expect(SIDE_PANEL_TABS).not.toContain("animatic");
  });
});
