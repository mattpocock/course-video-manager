import type { Activity } from "@cvm/core/features/active-time/activity";

const VIDEO_EDITOR = "/videos/:id/edit";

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
  ["/streaming", "filming"],
  ["/streaming/:id", "filming"],
  ["/av-calibration", "filming"],
  ["/diagram-playground", "diagramming"],
  ["/diagram-playground/:id", "diagramming"],
];

const segments = (pathname: string) =>
  pathname.split("/").filter((segment) => segment !== "");

const matches = (pattern: readonly string[], path: readonly string[]) =>
  pattern.length === path.length &&
  pattern.every((segment, i) => segment.startsWith(":") || segment === path[i]);

export const activityOfPath = (
  pathname: string,
  filming: boolean
): Activity | null => {
  const path = segments(pathname);
  if (matches(segments(VIDEO_EDITOR), path)) {
    return filming ? "filming" : "animatic-review";
  }
  const found = ACTIVITY_BY_ROUTE.find(([route]) =>
    matches(segments(route), path)
  );
  return found === undefined ? "other" : found[1];
};

export interface ActiveTimeSubject {
  readonly courseId: string | null;
  readonly videoId: string | null;
}

export const NO_SUBJECT: ActiveTimeSubject = { courseId: null, videoId: null };

export const subjectOfPath = (pathname: string): ActiveTimeSubject => {
  const [first, id] = segments(pathname);
  if (id === undefined) return NO_SUBJECT;
  if (first === "courses") return { courseId: id, videoId: null };
  if (first === "videos" || first === "streaming") {
    return { courseId: null, videoId: id };
  }
  return NO_SUBJECT;
};
