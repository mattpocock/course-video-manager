export const SIDE_PANEL_TABS = [
  "reference",
  "setup-instructions",
  "suggestions",
] as const;

export type SidePanelTab = (typeof SIDE_PANEL_TABS)[number];

export const DEFAULT_SIDE_PANEL_TAB: SidePanelTab = "suggestions";

export const SIDE_PANEL_TAB_STORAGE_KEY = "video-editor:side-panel-tab";

export const resolveSidePanelTab = ({
  persistedTab,
  hasReference,
}: {
  persistedTab: SidePanelTab | null;
  hasReference: boolean;
}): SidePanelTab => {
  const exists = (tab: SidePanelTab): boolean => {
    if (tab === "reference") return hasReference;
    return true;
  };

  if (persistedTab !== null && exists(persistedTab)) return persistedTab;

  return DEFAULT_SIDE_PANEL_TAB;
};
