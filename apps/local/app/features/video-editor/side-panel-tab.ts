export type SidePanelTab = "reference" | "script" | "animatic" | "suggestions";

export const SIDE_PANEL_TABS: readonly SidePanelTab[] = [
  "reference",
  "script",
  "animatic",
  "suggestions",
];

export const SIDE_PANEL_TAB_STORAGE_KEY = "video-editor:side-panel-tab";

export const resolveSidePanelTab = ({
  persistedTab,
  hasReference,
  hasAnimatic,
}: {
  persistedTab: SidePanelTab | null;
  hasReference: boolean;
  hasAnimatic: boolean;
}): SidePanelTab => {
  const exists = (tab: SidePanelTab): boolean => {
    if (tab === "animatic") return hasAnimatic;
    if (tab === "reference") return hasReference;
    return true;
  };

  if (persistedTab !== null && exists(persistedTab)) return persistedTab;

  return "script";
};
