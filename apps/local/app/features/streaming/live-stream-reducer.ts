import type { EffectReducer } from "use-effect-reducer";
import {
  isStreamOn,
  type StreamStatus,
} from "recorder-service/stream-protocol";
import type { SilenceLength } from "@/silence-detection-constants";
import {
  broadcastRefusal,
  type Broadcast,
  type BroadcastListAnswer,
  type ReconnectReason,
  type UnlistResult,
} from "./broadcast";
import {
  chatGaveUp,
  type BroadcastChatEvent,
  type BroadcastPick,
  type ChatSnapshot,
} from "./broadcast-chat";
import {
  chatHighlightReducer,
  NO_CHAT_HIGHLIGHT,
  type ChatHighlightAction,
  type ChatHighlightEffect,
  type ChatHighlightState,
} from "./chat-highlight-reducer";
import type { LiveStreamHeard } from "./live-stream-wire";
import {
  unlistAtEndStream,
  unlistFailedWords,
  unlistWhenEndedReducer,
  type UnlistWhenEndedAction,
  type UnlistWhenEndedEffect,
} from "./unlist-when-ended";

/**
 * The app-wide Live Stream surface, mounted at the app root like the Upload
 * Manager's Jobs, so what it holds survives leaving the Streaming tab. It
 * holds the Broadcast picker, the picked **Broadcast** and its chat buffer,
 * and **Go Live** / **End Stream** with the Live Stream's status as the
 * app server's recorder client says it on every page, and the **Chat
 * Highlight** showing
 * (`chat-highlight-reducer.ts`) (spec #2445). The app server reads the chat (`services/
 * broadcast-chat.ts`); this buffer is what the Streaming tab has heard of
 * it. Go Live is sent whatever is missing: the app server answers with every
 * reason that applies at once (ADR 0054, mattpocock/personal-wiki#1034).
 *
 * The Live Stream outlives the Streaming tab (ADR 0055, mattpocock/personal-wiki#1035): every page hears
 * it from the app server (`live-stream-heard`), and the Live indicator
 * links back to its Streaming tab while it is on.
 */
export namespace liveStreamReducer {
  export type BroadcastList =
    /** Not listed yet in this tab. */
    | { status: "unlisted" }
    | { status: "listed"; broadcasts: Broadcast[] }
    | { status: "needs-reconnect"; reason: ReconnectReason }
    | { status: "failed"; message: string };

  export type State = {
    broadcastList: BroadcastList;
    /** A listing is out. */
    listing: boolean;
    pickedBroadcast: Broadcast | null;
    /** Change was pressed: the list shows again until a Broadcast is picked. */
    changingBroadcast: boolean;
    /** The chat buffer: the picked Broadcast's chat, as the app server relays it. */
    chat: ChatSnapshot;
    /**
     * The chat's reconnects (#2558): which one this is, counted per tab, and
     * whether it has outlasted the grace, so a blip is never shown.
     */
    chatReconnect: { reconnect: number; shown: boolean };
    /**
     * The picked Broadcast's **Concurrent Viewers**, as the app server last
     * read them from YouTube; null while YouTube gives no count.
     */
    concurrentViewers: number | null;
    /** The Live Stream, as the recorder last said, and the Video it is open for. */
    stream: LiveStreamHeard;
    /** Go Live or End Stream was pressed and the app server has not answered. */
    pending: "going-live" | "ending" | null;
    /**
     * Why the last Go Live or End Stream did not happen, or End Stream's
     * unlist failed (`unlist-when-ended.ts`), until the next press.
     */
    refusal: string | null;
    /** Each Video's **Unlist When Ended** choice, once read or toggled. */
    unlistWhenEnded: Record<string, boolean>;
    /** The chat message on the Live Stream picture, if one is. */
    highlight: ChatHighlightState;
  };

  export type Action =
    /** The Streaming tab drew the Broadcast picker. */
    | { type: "broadcast-picker-shown" }
    | { type: "refresh-broadcasts-clicked" }
    | { type: "broadcasts-answered"; answer: BroadcastListAnswer }
    | { type: "broadcast-listing-failed"; message: string }
    | { type: "broadcast-clicked"; broadcastId: string }
    | { type: "change-broadcast-clicked" }
    /** New Broadcast created this Broadcast on YouTube (`new-broadcast-reducer.ts`). */
    | { type: "broadcast-created"; broadcast: Broadcast }
    /** Heard from the app server's chat (`GET /api/streaming/chat/events`). */
    | BroadcastChatEvent
    /** A reconnect's grace (`RECONNECT_GRACE_MS`) is over. */
    | {
        type: "chat-reconnect-grace-ended";
        broadcastId: string;
        reconnect: number;
      }
    /**
     * The app server's recorder client said the Live Stream (null: the
     * recorder closed), on every page (`live-stream-wire.ts`).
     */
    | { type: "live-stream-heard"; stream: LiveStreamHeard }
    | { type: "go-live-pressed"; videoId: string; silenceLength: SilenceLength }
    | { type: "go-live-answered" }
    | { type: "go-live-refused"; message: string }
    | { type: "end-stream-pressed"; videoId: string }
    | { type: "end-stream-answered"; unlist: UnlistResult }
    | { type: "end-stream-failed"; message: string }
    | UnlistWhenEndedAction
    | ChatHighlightAction;

  export type Effect =
    | { type: "list-broadcasts" }
    /** The app server reads this Broadcast's chat from now on. */
    | { type: "pick-broadcast"; pick: BroadcastPick }
    /** Start a streamed Recording Session and its Live Stream on `videoId`. */
    | {
        type: "go-live";
        videoId: string;
        broadcastId: string | null;
        silenceLength: SilenceLength;
      }
    /** `unlistWhenEnded`: make the Broadcast Unlisted once it is complete. */
    | { type: "end-stream"; videoId: string; unlistWhenEnded: boolean }
    /** Say `chat-reconnect-grace-ended` once the grace is over. */
    | { type: "await-reconnect-grace"; broadcastId: string; reconnect: number }
    | UnlistWhenEndedEffect
    | ChatHighlightEffect;
}

type State = liveStreamReducer.State;
type Action = liveStreamReducer.Action;
type Effect = liveStreamReducer.Effect;

export const createInitialLiveStreamState = (): State => ({
  broadcastList: { status: "unlisted" },
  listing: false,
  pickedBroadcast: null,
  changingBroadcast: false,
  stream: null,
  pending: null,
  refusal: null,
  unlistWhenEnded: {},
  highlight: NO_CHAT_HIGHLIGHT,
  chat: { broadcastId: null, connection: { state: "idle" }, messages: [] },
  chatReconnect: { reconnect: 0, shown: false },
  concurrentViewers: null,
});

/**
 * How long the chat may be reconnecting before the panel quietly says so.
 * YouTube ending a stream connection's answer is not reconnecting at all
 * (`services/broadcast-chat.ts`); this covers a real failure, which the app
 * server retries on its own within seconds, so only an outage that lasts
 * shows.
 */
export const RECONNECT_GRACE_MS = 10_000;

/** As many chat messages as the app server keeps (`broadcast-chat-live.server.ts`). */
const MAX_CHAT_MESSAGES = 500;

type Exec = (effect: Effect) => void;

/** A listed Broadcast by id, or `null`. */
const listedBroadcast = (state: State, id: string): Broadcast | null =>
  state.broadcastList.status === "listed"
    ? (state.broadcastList.broadcasts.find((b) => b.id === id) ?? null)
    : null;

const broadcastsAnswered = (
  state: State,
  answer: BroadcastListAnswer
): State => {
  if (answer.status === "needs-reconnect") {
    return {
      ...state,
      listing: false,
      broadcastList: { status: "needs-reconnect", reason: answer.reason },
    };
  }
  // The picked Broadcast follows YouTube's latest word on it; once it is no
  // longer upcoming or active it can't be streamed to. After a reload, it is
  // the one whose chat the app server kept.
  const pickedId = state.pickedBroadcast?.id ?? state.chat.broadcastId;
  return {
    ...state,
    listing: false,
    broadcastList: { status: "listed", broadcasts: answer.broadcasts },
    pickedBroadcast:
      pickedId === null
        ? null
        : (answer.broadcasts.find((b) => b.id === pickedId) ?? null),
  };
};

/**
 * Picking a Broadcast hands its chat to the app server, unless it has it and
 * is still reading it: picked again, a chat that gave up starts afresh.
 */
const broadcastClicked = (
  state: State,
  broadcastId: string,
  exec: Exec
): State => {
  const broadcast = listedBroadcast(state, broadcastId);
  if (!broadcast) return state;
  if (
    state.chat.broadcastId === broadcast.id &&
    !chatGaveUp(state.chat.connection)
  ) {
    return { ...state, pickedBroadcast: broadcast, changingBroadcast: false };
  }
  exec({
    type: "pick-broadcast",
    pick: { broadcastId: broadcast.id, liveChatId: broadcast.liveChatId },
  });
  return {
    ...state,
    pickedBroadcast: broadcast,
    changingBroadcast: false,
    chat: {
      broadcastId: broadcast.id,
      connection: { state: "connecting" },
      messages: [],
    },
  };
};

/**
 * A Broadcast New Broadcast created joins the list (in place of any listed
 * copy) and is picked, as a click on it would.
 */
const broadcastCreated = (
  state: State,
  broadcast: Broadcast,
  exec: Exec
): State => {
  const listed =
    state.broadcastList.status === "listed"
      ? state.broadcastList.broadcasts.filter((b) => b.id !== broadcast.id)
      : [];
  return broadcastClicked(
    {
      ...state,
      broadcastList: { status: "listed", broadcasts: [...listed, broadcast] },
    },
    broadcast.id,
    exec
  );
};

/**
 * A chat now reconnecting that wasn't starts its grace; any other state ends
 * the last reconnect.
 */
const followReconnect = (before: State, after: State, exec: Exec): State => {
  const { chat } = after;
  if (chat.connection.state !== "reconnecting") {
    return after.chatReconnect.shown
      ? { ...after, chatReconnect: { ...after.chatReconnect, shown: false } }
      : after;
  }
  if (
    before.chat.connection.state === "reconnecting" &&
    before.chat.broadcastId === chat.broadcastId
  )
    return after;
  const reconnect = after.chatReconnect.reconnect + 1;
  if (chat.broadcastId !== null)
    exec({
      type: "await-reconnect-grace",
      broadcastId: chat.broadcastId,
      reconnect,
    });
  return { ...after, chatReconnect: { reconnect, shown: false } };
};

/** The chat buffer follows what the app server's chat says. */
const chatHeard = (state: State, event: BroadcastChatEvent): State => {
  if (event.type === "chat-attached") {
    // The app server's pick wins: it is the chat being read.
    const id = event.chat.broadcastId;
    const pickedBroadcast =
      id === null || state.pickedBroadcast?.id === id
        ? state.pickedBroadcast
        : listedBroadcast(state, id);
    // A new listener, pick or End Stream starts with no count: the app
    // server sends the one it has next.
    return {
      ...state,
      chat: event.chat,
      pickedBroadcast,
      concurrentViewers: null,
    };
  }
  // A late word on a chat no longer picked.
  if (event.broadcastId !== state.chat.broadcastId) return state;
  if (event.type === "concurrent-viewers-changed") {
    return { ...state, concurrentViewers: event.concurrentViewers };
  }
  if (event.type === "chat-connection-changed") {
    return { ...state, chat: { ...state.chat, connection: event.connection } };
  }
  return {
    ...state,
    chat: {
      ...state.chat,
      messages: [...state.chat.messages, ...event.messages].slice(
        -MAX_CHAT_MESSAGES
      ),
    },
  };
};

/** Whether the Live Stream on `videoId` is running: from Go Live until it ended. */
export const isLiveOn = (state: State, videoId: string) =>
  state.stream?.videoId === videoId && isStreamOn(state.stream.status);

/** The Live Timer's start, while the Live Stream on `videoId` is on; else null. */
export const liveSinceOf = (state: State, videoId: string): string | null =>
  isLiveOn(state, videoId) ? (state.stream?.liveSince ?? null) : null;

/** The Live indicator every page shows while live, linking back to its Streaming tab. */
export type LiveIndicator = { videoId: string; href: string; words: string };

export const liveIndicator = (state: State): LiveIndicator | null => {
  const stream = state.stream;
  if (!stream || !isStreamOn(stream.status)) return null;
  return {
    videoId: stream.videoId,
    href: `/streaming/${stream.videoId}`,
    words: STATUS_WORDS[stream.status.kind] ?? "Live",
  };
};

export const liveStreamReducer: EffectReducer<State, Action, Effect> = (
  state,
  action,
  exec
) => {
  switch (action.type) {
    case "broadcast-picker-shown":
      // A list already shown stays until Matt asks for a refresh.
      if (state.listing || state.broadcastList.status === "listed") {
        return state;
      }
      exec({ type: "list-broadcasts" });
      return { ...state, listing: true };
    case "refresh-broadcasts-clicked":
      if (state.listing) return state;
      exec({ type: "list-broadcasts" });
      return { ...state, listing: true };
    case "broadcasts-answered":
      return broadcastsAnswered(state, action.answer);
    case "broadcast-listing-failed":
      return {
        ...state,
        listing: false,
        broadcastList: { status: "failed", message: action.message },
      };
    case "broadcast-clicked":
      return broadcastClicked(state, action.broadcastId, exec);
    case "change-broadcast-clicked":
      return { ...state, changingBroadcast: true };
    case "broadcast-created":
      return broadcastCreated(state, action.broadcast, exec);
    case "chat-attached":
    case "chat-message-received":
    case "chat-connection-changed":
    case "concurrent-viewers-changed":
      return followReconnect(state, chatHeard(state, action), exec);
    case "chat-reconnect-grace-ended":
      return action.broadcastId === state.chat.broadcastId &&
        action.reconnect === state.chatReconnect.reconnect &&
        state.chat.connection.state === "reconnecting"
        ? { ...state, chatReconnect: { ...state.chatReconnect, shown: true } }
        : state;
    case "live-stream-heard": {
      const next: State = { ...state, stream: action.stream };
      // A Live Stream that ended took its Chat Highlight with it (the
      // recorder closed it at the stop).
      return next.stream && isLiveOn(next, next.stream.videoId)
        ? next
        : { ...next, highlight: NO_CHAT_HIGHLIGHT };
    }
    case "go-live-pressed":
    case "go-live-answered":
    case "end-stream-answered":
    case "go-live-refused":
    case "end-stream-failed":
    case "end-stream-pressed":
      return goLiveReducer(state, action, exec);
    case "streaming-tab-shown":
    case "unlist-preference-read":
    case "unlist-when-ended-toggled":
      return unlistWhenEndedReducer(state, action, exec);
    case "chat-message-clicked":
    case "chat-highlight-shown":
    case "chat-highlight-hidden":
    case "chat-highlight-failed":
      return chatHighlightReducer(state, action, exec);
  }
};

/** Go Live and End Stream: one press out at a time, the answer shown. */
const goLiveReducer = (
  state: State,
  action: Extract<
    Action,
    {
      type:
        | "go-live-pressed"
        | "go-live-answered"
        | "end-stream-answered"
        | "go-live-refused"
        | "end-stream-failed"
        | "end-stream-pressed";
    }
  >,
  exec: (effect: Effect) => void
): State => {
  switch (action.type) {
    case "go-live-pressed":
      if (state.pending || isLiveOn(state, action.videoId)) return state;
      exec({
        type: "go-live",
        videoId: action.videoId,
        broadcastId: state.pickedBroadcast?.id ?? null,
        silenceLength: action.silenceLength,
      });
      return { ...state, pending: "going-live", refusal: null };
    case "go-live-answered":
      return { ...state, pending: null };
    case "end-stream-answered":
      return {
        ...state,
        pending: null,
        refusal:
          action.unlist.status === "failed"
            ? unlistFailedWords(action.unlist.message)
            : null,
      };
    case "go-live-refused":
    case "end-stream-failed":
      return { ...state, pending: null, refusal: action.message };
    case "end-stream-pressed":
      if (
        state.pending ||
        !isLiveOn(state, action.videoId) ||
        state.stream?.status.kind === "ending"
      )
        return state;
      exec({
        type: "end-stream",
        videoId: action.videoId,
        unlistWhenEnded: unlistAtEndStream(state, action.videoId),
      });
      return { ...state, pending: "ending", refusal: null };
  }
};

/** The Streaming tab's one main button, and what it says under it. */
export type GoLiveControl = {
  /** What a press does: the button reads Go Live or End Stream. */
  press: "go-live" | "end-stream";
  /** A press is out: the button waits. */
  busy: boolean;
  /** The Live Stream's state in words, or null before any Go Live. */
  status: string | null;
  refusal: string | null;
};

const STATUS_WORDS: Record<StreamStatus["kind"], string | null> = {
  idle: null,
  starting: "Starting the Live Stream…",
  connecting: "Connecting to YouTube…",
  live: "Live",
  reconnecting: "Reconnecting to YouTube…",
  ending: "Ending… viewers are catching up, then the Broadcast ends.",
  ended: null,
};

export const goLiveControl = (state: State, videoId: string): GoLiveControl => {
  const status = state.stream?.videoId === videoId ? state.stream.status : null;
  return {
    press: isLiveOn(state, videoId) ? "end-stream" : "go-live",
    // End Stream's wait (#2660) is a press already out, wherever it came from.
    busy: state.pending !== null || status?.kind === "ending",
    status:
      status?.kind === "ended"
        ? `The Live Stream ended: ${status.reason}`
        : status
          ? STATUS_WORDS[status.kind]
          : null,
    refusal: state.refusal,
  };
};

export type BroadcastPickerRow = {
  broadcast: Broadcast;
  picked: boolean;
  /** Why Go Live will refuse it, or `null`. */
  refusal: string | null;
};

/** The picker's rows: every listed Broadcast, the picked one marked. */
export const broadcastPickerRows = (state: State): BroadcastPickerRow[] =>
  state.broadcastList.status === "listed"
    ? state.broadcastList.broadcasts.map((broadcast) => ({
        broadcast,
        picked: state.pickedBroadcast?.id === broadcast.id,
        refusal: broadcastRefusal(broadcast),
      }))
    : [];

/**
 * What the Broadcast picker shows (#2558): the list until a Broadcast is
 * picked, then only the pick (with Change), so the chat gets the room.
 */
export type BroadcastPickerView =
  | { kind: "list" }
  | { kind: "picked"; broadcast: Broadcast; refusal: string | null };

export const broadcastPickerView = (state: State): BroadcastPickerView =>
  state.pickedBroadcast === null || state.changingBroadcast
    ? { kind: "list" }
    : {
        kind: "picked",
        broadcast: state.pickedBroadcast,
        refusal: broadcastRefusal(state.pickedBroadcast),
      };
