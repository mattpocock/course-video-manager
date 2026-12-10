export const ACTIVITIES_BY_PRECEDENCE = [
  "filming",
  "editing",
  "animatic-review",
  "planning",
  "other",
] as const;

export type Activity = (typeof ACTIVITIES_BY_PRECEDENCE)[number];

export const ACTIVE_TIME_IDLE_MS = 2 * 60_000;
