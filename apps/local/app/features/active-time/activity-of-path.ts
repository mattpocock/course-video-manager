import type { Activity } from "@cvm/core/features/active-time/activity";

const ACTIVITY_BY_ROUTE: ReadonlyArray<readonly [string, Activity | null]> = [
  ["/teleprompter", null],
  ["/stream-chat", null],
  ["/diagram-render", null],
  ["/view-image", null],
  ["/view-video", null],
  ["/courses/:id", "planning"],
  ["/courses/:id/sections/:id", "planning"],
  ["/courses/:id/planning", "planning"],
  ["/courses/:id/archived-lessons", "planning"],
  ["/pitches", "planning"],
  ["/pitches/:id", "planning"],
  ["/videos/:id/animatic", "animatic-review"],
  ["/videos/:id/edit", "editing"],
  ["/streaming", "filming"],
  ["/streaming/:id", "filming"],
  ["/av-calibration", "filming"],
];

const segments = (pathname: string) =>
  pathname.split("/").filter((segment) => segment !== "");

const matches = (pattern: readonly string[], path: readonly string[]) =>
  pattern.length === path.length &&
  pattern.every((segment, i) => segment.startsWith(":") || segment === path[i]);

export const activityOfPath = (pathname: string): Activity | null => {
  const path = segments(pathname);
  const found = ACTIVITY_BY_ROUTE.find(([route]) =>
    matches(segments(route), path)
  );
  return found === undefined ? "other" : found[1];
};
