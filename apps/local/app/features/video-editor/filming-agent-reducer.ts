import type { EffectEntity, EffectReducer } from "use-effect-reducer";
import { closeOpenBold } from "@/lib/close-open-bold";
import { MOST_RECENT_CLIP_COUNT } from "@/prompts/generate-suggest-next-clip";
import {
  estimateFilmingAgentTokens,
  readLastSuggestion,
  type FilmingAgentContextSource,
  type FilmingAgentEntry,
  type FilmingAgentRepoFile,
  type FilmingAgentUsage,
} from "@/prompts/filming-agent";
import {
  ALL_SOURCES_INCLUDED,
  PREVIOUS_VIDEO_CLIP_LIMIT,
  type TeleprompterSuggestion,
  type suggestionsReducer,
} from "./suggestions-reducer";

export namespace filmingAgentReducer {
  export type Entry = FilmingAgentEntry;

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

  export type Usage = FilmingAgentUsage & { sentEntries: number };

  export type SavedConversation = {
    videoId: string;
    heard: Heard;
    entries: Entry[];
    usage?: Usage;
  };

  export type Turn = {
    id: number;
    status: "streaming" | "failed";
    text: string;
    suggested: boolean;
    entryCount: number;
  };

  export type Included = suggestionsReducer.Included;
  export type RepoFile = suggestionsReducer.RepoFile;
  export type ToggleableSource = "diagram" | "previousVideo";

  export interface State {
    videoId: string;
    videoTitle: string;
    heardVideoId: string;
    open: boolean;
    context: EditorContext | null;
    heard: Heard;
    catchingUp: boolean;
    entries: Entry[];
    usage: Usage | null;
    turn: Turn | null;
    nextTurnId: number;
    stream: EffectEntity<State, Action> | null;
    teleprompter: { id: number; text: string };
    included: Included;
    diagramText: string;
    previousVideoClips: string[];
    repoFiles: RepoFile[];
    pickedFiles: string[];
    contextModalOpen: boolean;
  }

  export type Action =
    | { type: "suggestions-opened" }
    | { type: "suggestions-closed" }
    | { type: "editor-context-changed"; context: EditorContext }
    | { type: "refresh-clicked" }
    | { type: "clear-clicked" }
    | { type: "message-sent"; text: string }
    | { type: "retry-clicked" }
    | { type: "source-toggled"; source: ToggleableSource }
    | { type: "diagram-text-changed"; text: string }
    | { type: "repo-files-listed"; videoId: string; files: RepoFile[] }
    | { type: "repo-files-picked"; paths: string[] }
    | { type: "context-button-clicked" }
    | { type: "context-modal-dismissed" }
    | {
        type: "context-resolved";
        index: number;
        paths: readonly string[];
        files: readonly FilmingAgentRepoFile[];
      }
    | { type: "reply-chunk-received"; turnId: number; text: string }
    | {
        type: "reply-finished";
        turnId: number;
        usage?: FilmingAgentUsage | null;
      }
    | { type: "reply-failed"; turnId: number };

  export type Effect =
    | {
        type: "stream-reply";
        turnId: number;
        videoId: string;
        entries: Entry[];
      }
    | { type: "save-conversation"; conversation: SavedConversation }
    | { type: "forget-conversation" }
    | { type: "store-included-sources"; included: Included }
    | { type: "store-picked-files"; videoId: string; paths: string[] };
}

type State = filmingAgentReducer.State;
type Action = filmingAgentReducer.Action;
type Effect = filmingAgentReducer.Effect;
type Exec = Parameters<EffectReducer<State, Action, Effect>>[2];

const NOTHING_HEARD: filmingAgentReducer.Heard = {
  transcribed: [],
  clips: [],
  targetClipMockup: null,
};

const restored = (
  videoId: string,
  saved: filmingAgentReducer.SavedConversation | null
) => {
  if (!saved) {
    return {
      heardVideoId: videoId,
      heard: NOTHING_HEARD,
      entries: [],
      usage: null,
    };
  }
  const lastReply = saved.entries.findLast((entry) => entry.kind === "reply");
  return {
    heardVideoId: saved.videoId,
    heard: saved.heard,
    entries: saved.entries,
    usage: saved.usage ?? null,
    suggestion:
      saved.videoId === videoId && lastReply?.kind === "reply"
        ? (readLastSuggestion(lastReply.text) ?? "")
        : "",
  };
};

export const createInitialFilmingAgentState = (input: {
  videoId: string;
  videoTitle: string;
  saved?: filmingAgentReducer.SavedConversation | null;
  included?: filmingAgentReducer.Included;
  pickedFiles?: string[];
  previousVideoClips?: string[];
}): State => {
  const { suggestion = "", ...conversation } = restored(
    input.videoId,
    input.saved ?? null
  );
  return {
    videoId: input.videoId,
    videoTitle: input.videoTitle,
    ...conversation,
    open: false,
    context: null,
    catchingUp: false,
    turn: null,
    nextTurnId: 1,
    stream: null,
    teleprompter: { id: 0, text: suggestion },
    included: input.included ?? ALL_SOURCES_INCLUDED,
    diagramText: "",
    previousVideoClips: input.previousVideoClips ?? [],
    repoFiles: [],
    pickedFiles: input.pickedFiles ?? [],
    contextModalOpen: false,
  };
};

const isContextEntry = (entry: filmingAgentReducer.Entry) =>
  entry.kind === "context" || entry.kind === "repo-files";

const sentCount = (state: State) => {
  if (state.turn) return state.turn.entryCount;
  return state.entries.findLastIndex((entry) => entry.kind === "reply") + 1;
};

const wantedText = (
  state: State,
  context: filmingAgentReducer.EditorContext,
  source: FilmingAgentContextSource
): string | null => {
  switch (source) {
    case "animatic":
      return context.animatic;
    case "diagram":
      return state.included.diagram && state.diagramText.trim()
        ? state.diagramText
        : null;
    case "previous-video": {
      const text = state.previousVideoClips.join("\n");
      return state.included.previousVideo &&
        context.clips.length < PREVIOUS_VIDEO_CLIP_LIMIT &&
        text.trim()
        ? text
        : null;
    }
  }
};

const heardText = (
  entries: filmingAgentReducer.Entry[],
  source: FilmingAgentContextSource
): string | null => {
  for (const entry of entries.toReversed()) {
    if (entry.kind === "context" && entry.source === source) return entry.text;
    if (
      (entry.kind === "brief" || entry.kind === "now-on-video") &&
      source === "animatic"
    ) {
      return entry.animatic;
    }
  }
  return null;
};

const CONTEXT_SOURCES: readonly FilmingAgentContextSource[] = [
  "animatic",
  "diagram",
  "previous-video",
];

const syncContext = (state: State): State => {
  const { context } = state;
  if (!state.open || !context || state.entries.length === 0) return state;
  const sent = sentCount(state);
  let entries = state.entries;
  for (const source of CONTEXT_SOURCES) {
    const text = wantedText(state, context, source);
    if (text === heardText(entries, source)) continue;
    entries = entries.filter(
      (entry, i) =>
        i < sent || !(entry.kind === "context" && entry.source === source)
    );
    if (text !== null && text !== heardText(entries, source)) {
      entries = [...entries, { kind: "context", source, text }];
    }
  }
  const unsentFiles = (entry: filmingAgentReducer.Entry, i: number) =>
    i >= sent && entry.kind === "repo-files";
  const heardPaths = new Set(
    entries.flatMap((entry, i) =>
      entry.kind === "repo-files" && !unsentFiles(entry, i) ? entry.paths : []
    )
  );
  const listed = new Set(state.repoFiles.map((file) => file.path));
  const fresh = state.pickedFiles
    .filter((path) => listed.has(path) && !heardPaths.has(path))
    .sort();
  const pending = entries.find(unsentFiles);
  if (
    pending?.kind !== "repo-files" ||
    pending.paths.join("\n") !== fresh.join("\n")
  ) {
    entries = entries.filter((entry, i) => !unsentFiles(entry, i));
    if (fresh.length > 0) {
      entries = [...entries, { kind: "repo-files", paths: fresh, files: null }];
    }
  }
  const unchanged =
    entries.length === state.entries.length &&
    entries.every((entry, i) => entry === state.entries[i]);
  return unchanged ? state : { ...state, entries };
};

const contextResolved = (
  state: State,
  action: Extract<Action, { type: "context-resolved" }>
): State => {
  const entry = state.entries[action.index];
  if (
    entry?.kind !== "repo-files" ||
    entry.files !== null ||
    entry.paths.join("\n") !== action.paths.join("\n")
  ) {
    return state;
  }
  const entries = [...state.entries];
  entries[action.index] = { ...entry, files: action.files };
  return { ...state, entries };
};

const ask = (state: State, exec: Exec): State => {
  if (state.stream) exec.stop(state.stream);
  const id = state.nextTurnId;
  return {
    ...state,
    turn: {
      id,
      status: "streaming",
      text: "",
      suggested: false,
      entryCount: state.entries.length,
    },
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
    syncContext({
      ...state,
      heardVideoId: state.videoId,
      heard: { transcribed, clips, targetClipMockup },
      entries: [{ kind: "brief", animatic, targetClipMockup, clips }],
    }),
    exec
  );
};

const contextChanged = (
  state: State,
  context: filmingAgentReducer.EditorContext,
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
    return ask(syncContext(next), exec);
  }
  const { transcribed, clips, targetClipMockup } = context;
  const told: State = {
    ...next,
    heard: { transcribed, clips, targetClipMockup },
  };
  if (events.length === 0) return syncContext(told);
  return ask(
    syncContext({ ...told, entries: appendEvents(told.entries, events) }),
    exec
  );
};

const nowOnVideo = (
  state: State,
  context: filmingAgentReducer.EditorContext,
  exec: Exec
): State => {
  const { animatic, targetClipMockup, clips, transcribed } = context;
  return ask(
    syncContext({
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
    }),
    exec
  );
};

const appendEvents = (
  entries: filmingAgentReducer.Entry[],
  events: filmingAgentReducer.Entry[]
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
  context: filmingAgentReducer.EditorContext
): filmingAgentReducer.Entry => ({
  kind: "insertion-point-moved",
  recentClips: context.clips.slice(-MOST_RECENT_CLIP_COUNT),
  targetClipMockup: context.targetClipMockup,
});

const eventsBetween = (
  heard: filmingAgentReducer.Heard,
  context: filmingAgentReducer.EditorContext
): filmingAgentReducer.Entry[] => {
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
    ...deleted.map((clip): filmingAgentReducer.Entry => ({
      kind: "clip-deleted",
      transcript: clip.text,
    })),
    ...fresh.map((clip): filmingAgentReducer.Entry => ({
      kind: "clip-transcribed",
      transcript: clip.text,
      recentClips,
      targetClipMockup: context.targetClipMockup,
    })),
  ];
};

const chunkReceived = (
  state: State,
  turn: filmingAgentReducer.Turn,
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

const replyFinished = (
  state: State,
  turn: filmingAgentReducer.Turn,
  usage: FilmingAgentUsage | null | undefined
): State => {
  if (turn.text.trim() === "") {
    return { ...state, turn: { ...turn, status: "failed" }, stream: null };
  }
  return {
    ...state,
    entries: [
      ...state.entries.slice(0, turn.entryCount),
      { kind: "reply", text: turn.text },
      ...state.entries.slice(turn.entryCount),
    ],
    usage: usage ? { ...usage, sentEntries: turn.entryCount } : state.usage,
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

const lastTurnEntryIndex = (state: State) =>
  state.entries.findLastIndex((entry) => !isContextEntry(entry));

const isAwaitingReply = (state: State) => {
  const last = state.entries[lastTurnEntryIndex(state)];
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
      usage: null,
      turn: null,
      stream: null,
      catchingUp: false,
      teleprompter: { id: state.teleprompter.id, text: "" },
    },
    exec
  );
};

type ContextAction = Extract<
  Action,
  {
    type:
      | "source-toggled"
      | "diagram-text-changed"
      | "repo-files-listed"
      | "repo-files-picked"
      | "context-button-clicked"
      | "context-modal-dismissed"
      | "context-resolved";
  }
>;

const CONTEXT_ACTIONS = new Set<Action["type"]>([
  "source-toggled",
  "diagram-text-changed",
  "repo-files-listed",
  "repo-files-picked",
  "context-button-clicked",
  "context-modal-dismissed",
  "context-resolved",
]);

const isContextAction = (action: Action): action is ContextAction =>
  CONTEXT_ACTIONS.has(action.type);

const contextReducer = (
  state: State,
  action: ContextAction,
  exec: Exec
): State => {
  switch (action.type) {
    case "source-toggled": {
      const included = {
        ...state.included,
        [action.source]: !state.included[action.source],
      };
      exec({ type: "store-included-sources", included });
      return syncContext({ ...state, included });
    }

    case "diagram-text-changed":
      if (action.text === state.diagramText) return state;
      return syncContext({ ...state, diagramText: action.text });

    case "repo-files-listed":
      if (action.videoId !== state.videoId) return state;
      return syncContext({ ...state, repoFiles: action.files });

    case "repo-files-picked": {
      const pickedFiles = [...new Set(action.paths)].sort();
      exec({
        type: "store-picked-files",
        videoId: state.videoId,
        paths: pickedFiles,
      });
      return syncContext({ ...state, pickedFiles });
    }

    case "context-button-clicked":
      return { ...state, contextModalOpen: true };

    case "context-modal-dismissed":
      return { ...state, contextModalOpen: false };

    case "context-resolved":
      return contextResolved(state, action);
  }
};

const refreshClicked = (state: State, exec: Exec): State => {
  const at = lastTurnEntryIndex(state);
  if (!state.open || state.entries.length === 0) return state;
  return ask(
    {
      ...state,
      entries:
        state.entries[at]?.kind === "reply"
          ? state.entries.toSpliced(at, 1)
          : state.entries,
    },
    exec
  );
};

const reduce: EffectReducer<State, Action, Effect> = (state, action, exec) => {
  if (isContextAction(action)) return contextReducer(state, action, exec);
  switch (action.type) {
    case "suggestions-opened": {
      if (state.open) return state;
      const next = { ...state, open: true };
      return next.entries.length > 0
        ? syncContext({ ...next, catchingUp: true })
        : startIfReady(next, exec);
    }

    case "suggestions-closed":
      if (!state.open) return state;
      if (state.stream) exec.stop(state.stream);
      return { ...state, open: false, turn: null, stream: null };

    case "editor-context-changed":
      return contextChanged(state, action.context, exec);

    case "refresh-clicked":
      return refreshClicked(state, exec);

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
      return turn ? replyFinished(state, turn, action.usage) : state;
    }

    case "reply-failed": {
      const turn = currentTurn(state, action.turnId);
      return turn
        ? { ...state, turn: { ...turn, status: "failed" }, stream: null }
        : state;
    }
  }
};

export const filmingAgentStateReducer: EffectReducer<State, Action, Effect> = (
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
        ...(next.usage ? { usage: next.usage } : {}),
      },
    });
  }
  return next;
};

export const getFilmingAgentTeleprompterSuggestion = (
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

export const FILMING_AGENT_LENGTH_WARNING_AT = 0.8;

export const getFilmingAgentLengthWarning = (
  state: State
): { percent: number } | null => {
  if (!state.usage) return null;
  const { inputTokens, contextWindow, sentEntries } = state.usage;
  const since = estimateFilmingAgentTokens(state.entries.slice(sentEntries));
  const share = (inputTokens + since) / contextWindow;
  return share >= FILMING_AGENT_LENGTH_WARNING_AT
    ? { percent: Math.round(share * 100) }
    : null;
};
