import { describe, expect, it } from "vitest";
import { resolveSidePanelTab, SIDE_PANEL_TABS } from "./side-panel-tab";

describe("resolveSidePanelTab", () => {
  it("offers no Beats tab: Beats are deprecated", () => {
    expect(SIDE_PANEL_TABS).toEqual([
      "reference",
      "script",
      "animatic",
      "suggestions",
    ]);
  });

  it("honours a persisted Reference tab that still exists", () => {
    expect(
      resolveSidePanelTab({
        persistedTab: "reference",
        hasReference: true,
        hasAnimatic: true,
      })
    ).toBe("reference");
  });

  it("falls back to script when the persisted tab no longer exists", () => {
    expect(
      resolveSidePanelTab({
        persistedTab: "reference",
        hasReference: false,
        hasAnimatic: true,
      })
    ).toBe("script");
  });

  it("defaults to script even when a reference is selected", () => {
    expect(
      resolveSidePanelTab({
        persistedTab: null,
        hasReference: true,
        hasAnimatic: true,
      })
    ).toBe("script");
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

  it("falls back to script when the Clip Mockups are gone", () => {
    expect(
      resolveSidePanelTab({
        persistedTab: "animatic",
        hasReference: false,
        hasAnimatic: false,
      })
    ).toBe("script");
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
