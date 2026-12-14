import type { videoStateReducer } from "./video-state-reducer";

const EDITOR_SHORTCUT_ACTIONS: ReadonlySet<string> = new Set<
  videoStateReducer.Action["type"]
>([
  "press-space-bar",
  "press-delete",
  "press-return",
  "press-arrow-left",
  "press-arrow-right",
  "press-ctrl-arrow-left",
  "press-ctrl-arrow-right",
  "press-arrow-up",
  "press-arrow-down",
  "press-alt-arrow-up",
  "press-alt-arrow-down",
  "press-l",
  "press-k",
  "press-home",
  "press-end",
  "pause-toggle-key-pressed",
]);

export const isDroppedWithoutReplay = (
  state: videoStateReducer.State,
  action: videoStateReducer.Action
) =>
  !state.replay &&
  (EDITOR_SHORTCUT_ACTIONS.has(action.type) ||
    action.type === "click-teleprompter-mark");
