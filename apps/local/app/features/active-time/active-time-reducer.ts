import type { EffectEntity, EffectReducer } from "use-effect-reducer";
import {
  ACTIVE_TIME_IDLE_MS,
  type ActiveTimeSpanSend,
  type Activity,
} from "@cvm/core/features/active-time/activity";
import {
  activityOfPath,
  NO_SUBJECT,
  subjectOfPath,
  type ActiveTimeSubject,
} from "./activity-of-path";

export const ACTIVE_TIME_HEARTBEAT_MS = 30_000;

const MAX_UNSENT = 200;

export interface ActiveTimeSpan extends ActiveTimeSubject {
  readonly id: string;
  readonly activity: Activity;
  readonly route: string | null;
  readonly startedAt: number;
  readonly endedAt: number;
}

interface Stretch extends ActiveTimeSubject {
  readonly id: string;
  readonly activity: Activity;
  readonly route: string | null;
  readonly startedAt: number;
  readonly lastInteractionAt: number;
}

export namespace activeTimeReducer {
  export type State = {
    pageId: string;
    stretchesOpened: number;
    attending: boolean;
    playing: boolean;
    filming: boolean;
    pathname: string | null;
    route: string | null;
    activity: Activity | null;
    subject: ActiveTimeSubject;
    open: Stretch | null;
    unsent: readonly ActiveTimeSpan[];
    idleWait: EffectEntity<State, Action> | null;
    heartbeat: EffectEntity<State, Action> | null;
  };

  export type Action =
    | { type: "window-focused"; at: number }
    | { type: "window-left"; at: number }
    | { type: "page-hidden"; at: number }
    | { type: "interacted"; at: number }
    | { type: "playback-changed"; playing: boolean; at: number }
    | { type: "route-changed"; pathname: string; route: string; at: number }
    | { type: "filming-changed"; filming: boolean; at: number }
    | { type: "idle-elapsed"; at: number }
    | { type: "heartbeat-elapsed"; at: number }
    | { type: "send-succeeded"; spans: readonly ActiveTimeSpan[] }
    | { type: "send-failed" };

  export type Effect =
    | { type: "wait-for-idle"; ms: number }
    | { type: "wait-for-heartbeat"; ms: number }
    | {
        type: "flush";
        at: number;
        spans: readonly ActiveTimeSpan[];
        transport: "fetch" | "beacon";
      };
}

type State = activeTimeReducer.State;
type Action = activeTimeReducer.Action;
type Effect = activeTimeReducer.Effect;
type Exec = Parameters<EffectReducer<State, Action, Effect>>[2];

export const spansToSend = (
  flushed: Extract<Effect, { type: "flush" }>
): ActiveTimeSpanSend[] =>
  flushed.spans.map((span) => ({
    id: span.id,
    activity: span.activity,
    courseId: span.courseId,
    videoId: span.videoId,
    route: span.route,
    startedAgoMs: Math.max(0, flushed.at - span.startedAt),
    endedAgoMs: Math.max(0, flushed.at - span.endedAt),
  }));

export const createInitialActiveTimeState = (pageId: string): State => ({
  pageId,
  stretchesOpened: 0,
  attending: false,
  playing: false,
  filming: false,
  pathname: null,
  route: null,
  activity: null,
  subject: NO_SUBJECT,
  open: null,
  unsent: [],
  idleWait: null,
  heartbeat: null,
});

const stretchId = (pageId: string, n: number) =>
  `${pageId.slice(0, 24)}${n.toString(16).padStart(12, "0")}`;

const stopTimers = (state: State, exec: Exec): State => {
  if (state.idleWait) exec.stop(state.idleWait);
  if (state.heartbeat) exec.stop(state.heartbeat);
  return { ...state, idleWait: null, heartbeat: null };
};

const withUnsent = (state: State, span: ActiveTimeSpan): State => ({
  ...state,
  unsent: [...state.unsent.filter((s) => s.id !== span.id), span].slice(
    -MAX_UNSENT
  ),
});

const flush = (
  state: State,
  at: number,
  transport: "fetch" | "beacon",
  exec: Exec
): State => {
  if (state.unsent.length === 0) return state;
  exec({ type: "flush", at, transport, spans: state.unsent });
  return state;
};

const spanOf = (open: Stretch, endedAt: number): ActiveTimeSpan => ({
  id: open.id,
  activity: open.activity,
  route: open.route,
  courseId: open.courseId,
  videoId: open.videoId,
  startedAt: open.startedAt,
  endedAt: Math.max(open.startedAt, endedAt),
});

const close = (state: State, endedAt: number, exec: Exec): State => {
  if (!state.open) return state;
  const stopped = stopTimers({ ...state, open: null }, exec);
  return withUnsent(stopped, spanOf(state.open, endedAt));
};

const openStretch = (state: State, at: number, exec: Exec): State => {
  if (state.open || !state.attending || state.activity === null) return state;
  const n = state.stretchesOpened + 1;
  return {
    ...state,
    stretchesOpened: n,
    open: {
      id: stretchId(state.pageId, n),
      activity: state.activity,
      route: state.route,
      courseId: state.subject.courseId,
      videoId: state.subject.videoId,
      startedAt: at,
      lastInteractionAt: at,
    },
    idleWait: exec({ type: "wait-for-idle", ms: ACTIVE_TIME_IDLE_MS }),
    heartbeat: exec({
      type: "wait-for-heartbeat",
      ms: ACTIVE_TIME_HEARTBEAT_MS,
    }),
  };
};

const touch = (state: State, at: number): State =>
  state.open
    ? { ...state, open: { ...state.open, lastInteractionAt: at } }
    : state;

const closeAndFlush = (
  state: State,
  closed: { endedAt: number; at: number; transport: "fetch" | "beacon" },
  exec: Exec
) =>
  flush(close(state, closed.endedAt, exec), closed.at, closed.transport, exec);

const samePlace = (
  state: State,
  activity: Activity | null,
  subject: ActiveTimeSubject,
  route: string | null
) =>
  activity === state.activity &&
  route === state.route &&
  subject.courseId === state.subject.courseId &&
  subject.videoId === state.subject.videoId;

const moveTo = (
  state: State,
  where: { pathname: string; route: string | null; filming: boolean },
  at: number,
  exec: Exec
): State => {
  const { route, ...rest } = where;
  const placed = { ...state, ...rest };
  const activity = activityOfPath(where.pathname, where.filming);
  const subject = subjectOfPath(where.pathname);
  if (samePlace(placed, activity, subject, route)) return placed;
  const closed = closeAndFlush(
    placed,
    { endedAt: at, at, transport: "fetch" },
    exec
  );
  const moved = { ...closed, activity, subject, route };
  return state.open ? openStretch(moved, at, exec) : moved;
};

export const activeTimeReducer: EffectReducer<State, Action, Effect> = (
  state,
  action,
  exec
) => {
  switch (action.type) {
    case "window-focused": {
      const focused = { ...state, attending: true };
      return state.playing ? openStretch(focused, action.at, exec) : focused;
    }
    case "window-left":
      return closeAndFlush(
        { ...state, attending: false },
        { endedAt: action.at, at: action.at, transport: "fetch" },
        exec
      );
    case "page-hidden":
      return closeAndFlush(
        { ...state, attending: false },
        { endedAt: action.at, at: action.at, transport: "beacon" },
        exec
      );
    case "interacted":
      if (state.open) return touch(state, action.at);
      return openStretch(state, action.at, exec);
    case "playback-changed": {
      if (state.playing === action.playing) return state;
      const changed = touch({ ...state, playing: action.playing }, action.at);
      return action.playing ? openStretch(changed, action.at, exec) : changed;
    }
    case "route-changed":
      return moveTo(
        state,
        {
          pathname: action.pathname,
          route: action.route,
          filming: state.filming,
        },
        action.at,
        exec
      );
    case "filming-changed":
      if (state.pathname === null) return { ...state, filming: action.filming };
      return moveTo(
        state,
        {
          pathname: state.pathname,
          route: state.route,
          filming: action.filming,
        },
        action.at,
        exec
      );
    case "idle-elapsed": {
      if (!state.open) return state;
      if (state.playing) {
        return {
          ...state,
          idleWait: exec({ type: "wait-for-idle", ms: ACTIVE_TIME_IDLE_MS }),
        };
      }
      const idleFor = action.at - state.open.lastInteractionAt;
      if (idleFor >= ACTIVE_TIME_IDLE_MS) {
        return closeAndFlush(
          state,
          {
            endedAt: state.open.lastInteractionAt,
            at: action.at,
            transport: "fetch",
          },
          exec
        );
      }
      return {
        ...state,
        idleWait: exec({
          type: "wait-for-idle",
          ms: ACTIVE_TIME_IDLE_MS - idleFor,
        }),
      };
    }
    case "heartbeat-elapsed": {
      if (!state.open) return state;
      const endedAt = state.playing ? action.at : state.open.lastInteractionAt;
      const sent = flush(
        withUnsent(state, spanOf(state.open, endedAt)),
        action.at,
        "fetch",
        exec
      );
      return {
        ...sent,
        heartbeat: exec({
          type: "wait-for-heartbeat",
          ms: ACTIVE_TIME_HEARTBEAT_MS,
        }),
      };
    }
    case "send-failed":
      return state;
    case "send-succeeded": {
      const sentUpTo = new Map(
        action.spans.map((span) => [span.id, span.endedAt])
      );
      const unsent = state.unsent.filter(
        (span) => span.endedAt > (sentUpTo.get(span.id) ?? -Infinity)
      );
      return unsent.length === state.unsent.length
        ? state
        : { ...state, unsent };
    }
  }
};
