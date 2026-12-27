import type { EffectEntity, EffectReducer } from "use-effect-reducer";
import { closeOpenBold } from "@/lib/close-open-bold";
import { MOST_RECENT_CLIP_COUNT } from "@/prompts/generate-suggest-next-clip";
import { readLastSuggestion, type ProducerEntry } from "@/prompts/producer";
import type { TeleprompterSuggestion } from "./suggestions-reducer";

export namespace producerReducer {
  export type Entry = ProducerEntry;

  export type EditorContext = {
    animatic: string;
    targetClipMockup: string | null;
    clips: string[];
    transcribed: { id: string; text: string }[];
  };

  export type Heard = Pick<
    EditorContext,
    "transcribed" | "clips" | "targetClipMockup"
  >;

  export type SavedConversation = {
    videoId: string;
    heard: Heard;
    entries: Entry[];
  };

  export type Turn = {
    id: number;
    status: "streaming" | "failed";
    text: string;
    suggested: boolean;
  };

  export interface State {
    videoId: string;
    videoTitle: string;
    heardVideoId: string;
    open: boolean;
    context: EditorContext | null;
    heard: Heard;
    catchingUp: boolean;
    entries: Entry[];
    turn: Turn | null;
    nextTurnId: number;
    stream: EffectEntity<State, Action> | null;
    teleprompter: { id: number; text: string };
  }

  export type Action =
    | { type: "suggestions-opened" }
    | { type: "suggestions-closed" }
    | { type: "editor-context-changed"; context: EditorContext }
    | { type: "refresh-clicked" }
    | { type: "clear-clicked" }
    | { type: "message-sent"; text: string }
    | { type: "retry-clicked" }
    | { type: "reply-chunk-received"; turnId: number; text: string }
    | { type: "reply-finished"; turnId: number }
    | { type: "reply-failed"; turnId: number };

  export type Effect =
    | {
        type: "stream-reply";
        turnId: number;
        videoId: string;
        entries: Entry[];
      }
    | { type: "save-conversation"; conversation: SavedConversation }
    | { type: "forget-conversation" };
}

type State = producerReducer.State;
type Action = producerReducer.Action;
type Effect = producerReducer.Effect;
type Exec = Parameters<EffectReducer<State, Action, Effect>>[2];

export const createInitialProducerState = (input: {
  videoId: string;
  videoTitle: string;
  saved?: producerReducer.SavedConversation | null;
}): State => {
  const saved = input.saved ?? null;
  const sameVideo = saved?.videoId === input.videoId;
  const lastReply = saved?.entries.findLast((entry) => entry.kind === "reply");
  return {
    videoId: input.videoId,
    videoTitle: input.videoTitle,
    heardVideoId: saved?.videoId ?? input.videoId,
    open: false,
    context: null,
    heard: saved?.heard ?? {
      transcribed: [],
      clips: [],
      targetClipMockup: null,
    },
    catchingUp: false,
    entries: saved?.entries ?? [],
    turn: null,
    nextTurnId: 1,
    stream: null,
    teleprompter: {
      id: 0,
      text:
        sameVideo && lastReply?.kind === "reply"
          ? (readLastSuggestion(lastReply.text) ?? "")
          : "",
    },
  };
};

const ask = (state: State, exec: Exec): State => {
  if (state.stream) exec.stop(state.stream);
  const id = state.nextTurnId;
  return {
    ...state,
    turn: { id, status: "streaming", text: "", suggested: false },
    nextTurnId: id + 1,
    stream: exec({
      type: "stream-reply",
      turnId: id,
      videoId: state.videoId,
      entries: state.entries,
    }),
  };
};

const startIfReady = (state: State, exec: Exec): State => {
  if (!state.open || !state.context || state.entries.length > 0) return state;
  const { animatic, targetClipMockup, clips, transcribed } = state.context;
  return ask(
    {
      ...state,
      heardVideoId: state.videoId,
      heard: { transcribed, clips, targetClipMockup },
      entries: [{ kind: "brief", animatic, targetClipMockup, clips }],
    },
    exec
  );
};

const contextChanged = (
  state: State,
  context: producerReducer.EditorContext,
  exec: Exec
): State => {
  const next: State = { ...state, context, catchingUp: false };
  if (!next.open) return next;
  if (next.entries.length === 0) return startIfReady(next, exec);
  if (next.heardVideoId !== next.videoId)
    return nowOnVideo(next, context, exec);
  const changes = eventsBetween(next.heard, context);
  const events =
    state.catchingUp && changes.length > 0
      ? [insertionPointMoved(context)]
      : changes;
  if (state.catchingUp && events.length === 0 && isAwaitingReply(next)) {
    return ask(next, exec);
  }
  const { transcribed, clips, targetClipMockup } = context;
  const told: State = {
    ...next,
    heard: { transcribed, clips, targetClipMockup },
  };
  if (events.length === 0) return told;
  return ask({ ...told, entries: appendEvents(told.entries, events) }, exec);
};

const nowOnVideo = (
  state: State,
  context: producerReducer.EditorContext,
  exec: Exec
): State => {
  const { animatic, targetClipMockup, clips, transcribed } = context;
  return ask(
    {
      ...state,
      heardVideoId: state.videoId,
      heard: { transcribed, clips, targetClipMockup },
      entries: [
        ...state.entries,
        {
          kind: "now-on-video",
          video: state.videoTitle,
          animatic,
          targetClipMockup,
          clips,
        },
      ],
    },
    exec
  );
};

const appendEvents = (
  entries: producerReducer.Entry[],
  events: producerReducer.Entry[]
) =>
  events.reduce(
    (acc, event) =>
      event.kind === "insertion-point-moved" &&
      acc.at(-1)?.kind === "insertion-point-moved"
        ? [...acc.slice(0, -1), event]
        : [...acc, event],
    entries
  );

const insertionPointMoved = (
  context: producerReducer.EditorContext
): producerReducer.Entry => ({
  kind: "insertion-point-moved",
  recentClips: context.clips.slice(-MOST_RECENT_CLIP_COUNT),
  targetClipMockup: context.targetClipMockup,
});

const eventsBetween = (
  heard: producerReducer.Heard,
  context: producerReducer.EditorContext
): producerReducer.Entry[] => {
  const now = new Set(context.transcribed.map((clip) => clip.id));
  const before = new Set(heard.transcribed.map((clip) => clip.id));
  const deleted = heard.transcribed.filter((clip) => !now.has(clip.id));
  const fresh = context.transcribed.filter((clip) => !before.has(clip.id));
  const recentClips = context.clips.slice(-MOST_RECENT_CLIP_COUNT);
  if (deleted.length === 0 && fresh.length === 0) {
    const moved =
      context.targetClipMockup !== heard.targetClipMockup ||
      JSON.stringify(context.clips) !== JSON.stringify(heard.clips);
    return moved ? [insertionPointMoved(context)] : [];
  }
  return [
    ...deleted.map((clip): producerReducer.Entry => ({
      kind: "clip-deleted",
      transcript: clip.text,
    })),
    ...fresh.map((clip): producerReducer.Entry => ({
      kind: "clip-transcribed",
      transcript: clip.text,
      recentClips,
      targetClipMockup: context.targetClipMockup,
    })),
  ];
};

const chunkReceived = (
  state: State,
  turn: producerReducer.Turn,
  text: string
) => {
  const suggestion = readLastSuggestion(text);
  const opensFirstTag = suggestion !== null && !turn.suggested;
  return {
    ...state,
    turn: { ...turn, text, suggested: suggestion !== null },
    teleprompter:
      suggestion === null
        ? state.teleprompter
        : {
            id: opensFirstTag ? turn.id : state.teleprompter.id,
            text: suggestion,
          },
  };
};

const replyFinished = (state: State, turn: producerReducer.Turn): State => {
  if (turn.text.trim() === "") {
    return { ...state, turn: { ...turn, status: "failed" }, stream: null };
  }
  return {
    ...state,
    entries: [...state.entries, { kind: "reply", text: turn.text }],
    turn: null,
    stream: null,
    teleprompter: turn.suggested
      ? state.teleprompter
      : { id: state.teleprompter.id, text: "" },
  };
};

const messageSent = (state: State, message: string, exec: Exec): State => {
  const text = message.trim();
  if (!state.open || state.entries.length === 0 || text === "") return state;
  return ask(
    { ...state, entries: [...state.entries, { kind: "author-message", text }] },
    exec
  );
};

const isAwaitingReply = (state: State) => {
  const last = state.entries.at(-1);
  return last !== undefined && last.kind !== "reply";
};

const currentTurn = (state: State, turnId: number) =>
  state.turn?.id === turnId && state.turn.status === "streaming"
    ? state.turn
    : null;

const cleared = (state: State, exec: Exec): State => {
  if (state.stream) exec.stop(state.stream);
  return startIfReady(
    {
      ...state,
      entries: [],
      turn: null,
      stream: null,
      catchingUp: false,
      teleprompter: { id: state.teleprompter.id, text: "" },
    },
    exec
  );
};

const reduce: EffectReducer<State, Action, Effect> = (state, action, exec) => {
  switch (action.type) {
    case "suggestions-opened": {
      if (state.open) return state;
      const next = { ...state, open: true };
      return next.entries.length > 0
        ? { ...next, catchingUp: true }
        : startIfReady(next, exec);
    }

    case "suggestions-closed":
      if (!state.open) return state;
      if (state.stream) exec.stop(state.stream);
      return { ...state, open: false, turn: null, stream: null };

    case "editor-context-changed":
      return contextChanged(state, action.context, exec);

    case "refresh-clicked": {
      const last = state.entries.at(-1);
      if (!state.open || last === undefined) return state;
      return ask(
        {
          ...state,
          entries:
            last.kind === "reply" ? state.entries.slice(0, -1) : state.entries,
        },
        exec
      );
    }

    case "message-sent":
      return messageSent(state, action.text, exec);

    case "retry-clicked":
      return state.open && state.turn?.status === "failed"
        ? ask(state, exec)
        : state;

    case "clear-clicked":
      return cleared(state, exec);

    case "reply-chunk-received": {
      const turn = currentTurn(state, action.turnId);
      return turn ? chunkReceived(state, turn, action.text) : state;
    }

    case "reply-finished": {
      const turn = currentTurn(state, action.turnId);
      return turn ? replyFinished(state, turn) : state;
    }

    case "reply-failed": {
      const turn = currentTurn(state, action.turnId);
      return turn
        ? { ...state, turn: { ...turn, status: "failed" }, stream: null }
        : state;
    }
  }
};

export const producerStateReducer: EffectReducer<State, Action, Effect> = (
  state,
  action,
  exec
) => {
  const next = reduce(state, action, exec);
  if (next.entries === state.entries) return next;
  if (next.entries.length === 0) {
    exec({ type: "forget-conversation" });
  } else {
    exec({
      type: "save-conversation",
      conversation: {
        videoId: next.heardVideoId,
        heard: next.heard,
        entries: next.entries,
      },
    });
  }
  return next;
};

export const getProducerTeleprompterSuggestion = (
  state: State
): TeleprompterSuggestion | null =>
  state.open
    ? {
        id: state.teleprompter.id,
        text: closeOpenBold(state.teleprompter.text),
        previousClips: (state.context?.clips ?? []).slice(
          -MOST_RECENT_CLIP_COUNT
        ),
      }
    : null;
