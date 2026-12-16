export const ACTIVITIES_BY_PRECEDENCE = [
  "filming",
  "diagramming",
  "editing",
  "video-review",
  "animatic-review",
  "planning",
  "other",
] as const;

export type Activity = (typeof ACTIVITIES_BY_PRECEDENCE)[number];

export const ACTIVE_TIME_IDLE_MS = 2 * 60_000;

export const ACTIVITIES_AS_SQL_LIST = ACTIVITIES_BY_PRECEDENCE.map(
  (activity) => `'${activity}'`
).join(", ");

export interface ActiveTimeSpanSend {
  readonly id: string;
  readonly activity: Activity;
  readonly courseId: string | null;
  readonly videoId: string | null;
  readonly route: string | null;
  readonly startedAgoMs: number;
  readonly endedAgoMs: number;
}
