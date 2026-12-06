/**
 * Everything the teleprompter window knows, as one state machine.
 *
 * This window is driven entirely from outside itself — the editor's heartbeat,
 * the content poll, the view setting, Stream Deck presses. Held as separate
 * `useState`s those arrive as a pile of effects that each set one field, and
 * the interesting behaviour (a poll landing mid-take, moving to a video that
 * hasn't loaded yet) ends up spread across their dependency arrays
 * where it can't be seen or tested.
 *
 * So every input is an action and the transitions live here, pure. `at`
 * timestamps are passed in rather than read from the clock so the time-sensitive
 * rules are testable.
 */
import type {
  CaptureStatus,
  ClipMarks,
  ClipMarkIds,
} from "@/lib/teleprompter-protocol";
import type { AnimaticLine } from "@/features/animatic/animatic-lines";
import type { TeleprompterView } from "./teleprompter-view";

/** How long after a pong the editor is presumed still there. */
export const EDITOR_ALIVE_MS = 5000;

export namespace teleprompterSession {
  export interface Content {
    title: string;
    setupInstructions: string;
    animatic: readonly AnimaticLine[];
  }

  /**
   * The editor's Suggestion, with the Clips just before it shown above it, in
   * the same type.
   */
  export interface Suggestion {
    /** A new id is a new suggestion, which the glass centres. */
    id: number;
    /** Streams in; empty until the first words arrive. */
    text: string;
    /** Transcripts, oldest first: context, not lines to read. */
    previousClips: string[];
  }

  export interface State {
    editorConnected: boolean;
    /** When the editor last said anything, for the liveness check. */
    lastPongAt: number;
    videoId: string | null;
    capture: CaptureStatus;
    /**
     * This recording session's clips and what state each is in, as last pushed
     * by the editor. Held rather than derived: the glass has no access to the
     * clip reducer.
     */
    marks: ClipMarks;
    /**
     * The Clip each mark stands for, same order as `marks`, so a clicked dot
     * can name its Clip. Empty from an editor too old to send them.
     */
    markClipIds: ClipMarkIds;
    /**
     * The Clip the editor's player is playing, as last pushed. `null` when it
     * is paused, or there is nobody to ask. Its dot is drawn light blue.
     */
    playingClipId: string | null;
    /**
     * The newest transcribed clip in this recording session, as last pushed by
     * the editor. `null` when there is none, or nobody to ask.
     */
    latestTranscript: string | null;
    /**
     * How long the Video runs so far, in seconds, as last pushed by the
     * editor. `null` when there is nobody to ask.
     */
    videoLengthSeconds: number | null;
    /**
     * The editor's Suggestion, as last pushed, shown in the Suggestion view.
     * `null` when there is none, or nobody to ask.
     */
    suggestion: Suggestion | null;
    content: Content;
    view: TeleprompterView;
  }

  export type Action =
    /**
     * The editor pushed what it has open, because something about it changed
     * (or because we just said hello). Never arrives on a timer.
     */
    | {
        type: "editor-state";
        videoId: string | null;
        capture: CaptureStatus;
        /** Absent from an editor running older code; treated as no session. */
        marks?: ClipMarks;
        /** Absent from an editor running older code; treated as none. */
        markClipIds?: ClipMarkIds;
        /** Absent from an editor running older code; treated as paused. */
        playingClipId?: string | null;
        /** Absent from an editor running older code; treated as none. */
        latestTranscript?: string | null;
        /** Absent from an editor running older code; treated as unknown. */
        videoLengthSeconds?: number | null;
        /** Absent from an editor running older code; treated as none. */
        suggestion?: string | null;
        /** Absent from an editor running older code; treated as 0. */
        suggestionId?: number | null;
        /** Absent from an editor running older code; treated as none. */
        suggestionPreviousClips?: string[];
        at: number;
      }
    /** A bare pong: the editor is still there, and nothing has changed. */
    | { type: "editor-alive"; at: number }
    | { type: "editor-disconnected" }
    /** The heartbeat timer, checking whether the editor has gone quiet. */
    | { type: "liveness-checked"; at: number }
    | { type: "content-fetched"; videoId: string; content: Content; at: number }
    | { type: "view-chosen"; view: TeleprompterView };

  export const EMPTY_CONTENT: Content = {
    title: "",
    setupInstructions: "",
    animatic: [],
  };

  /** No session under way, or nobody to ask. */
  export const NO_MARKS: ClipMarks = [];

  export const initialState: State = {
    editorConnected: false,
    lastPongAt: 0,
    videoId: null,
    capture: "not-recording",
    marks: NO_MARKS,
    markClipIds: [],
    playingClipId: null,
    latestTranscript: null,
    videoLengthSeconds: null,
    suggestion: null,
    content: EMPTY_CONTENT,
    view: "suggestion",
  };

  export const reducer = (state: State, action: Action): State => {
    switch (action.type) {
      case "editor-alive":
        return state.editorConnected && state.lastPongAt === action.at
          ? state
          : { ...state, editorConnected: true, lastPongAt: action.at };

      case "editor-state": {
        const videoChanged = action.videoId !== state.videoId;
        return {
          ...state,
          editorConnected: true,
          lastPongAt: action.at,
          videoId: action.videoId,
          capture: action.capture,
          // A different video's leftovers aren't this video's problem.
          marks: videoChanged ? NO_MARKS : (action.marks ?? NO_MARKS),
          markClipIds: videoChanged ? [] : (action.markClipIds ?? []),
          playingClipId: action.playingClipId ?? null,
          latestTranscript: videoChanged
            ? null
            : (action.latestTranscript ?? null),
          // Unlike the session's leftovers, the length always describes the
          // video it arrived with, so a new video's first push is believed.
          videoLengthSeconds: action.videoLengthSeconds ?? null,
          suggestion:
            videoChanged || action.suggestion == null
              ? null
              : {
                  id: action.suggestionId ?? 0,
                  text: action.suggestion,
                  previousClips: action.suggestionPreviousClips ?? [],
                },
          // A different video means the content on screen belongs to the last
          // one. Drop it rather than showing it under the new title.
          content: videoChanged ? EMPTY_CONTENT : state.content,
        };
      }

      case "editor-disconnected":
        return { ...initialState, view: state.view };

      case "view-chosen":
        return state.view === action.view
          ? state
          : { ...state, view: action.view };

      case "liveness-checked":
        if (
          !state.editorConnected ||
          action.at - state.lastPongAt <= EDITOR_ALIVE_MS
        ) {
          return state;
        }
        // Stop short of clearing the content: the editor window being closed or
        // reloaded shouldn't wipe the glass mid-take.
        return {
          ...state,
          editorConnected: false,
          capture: "not-recording",
          // Marks we can no longer refresh are worse than no marks: a frozen
          // row of dots reads as a live claim about clips nobody is reporting
          // on any more.
          marks: NO_MARKS,
          markClipIds: [],
          playingClipId: null,
          latestTranscript: null,
          videoLengthSeconds: null,
          // A suggestion nobody can withdraw would stay on the glass for good.
          suggestion: null,
        };

      case "content-fetched": {
        if (action.videoId !== state.videoId) return state;
        // Identity is preserved when nothing moved, so an unchanged poll can't
        // re-render the glass and jog the reading position mid-take.
        return isSameContent(state.content, action.content)
          ? state
          : { ...state, content: action.content };
      }
    }
  };

  const isSameContent = (a: Content, b: Content): boolean =>
    a.title === b.title &&
    a.setupInstructions === b.setupInstructions &&
    JSON.stringify(a.animatic) === JSON.stringify(b.animatic);

  export type GlassBody =
    | { kind: "suggestion"; suggestion: Suggestion }
    | { kind: "animatic"; lines: readonly AnimaticLine[] }
    | { kind: "empty"; message: string };

  export interface Glass {
    setupInstructions: string | null;
    body: GlassBody;
  }

  export const glass = (state: State): Glass => {
    if (!state.videoId) {
      return {
        setupInstructions: null,
        body: {
          kind: "empty",
          message: state.editorConnected
            ? "No video open in the editor."
            : "Waiting for a Video Editor window.",
        },
      };
    }
    const setupInstructions =
      state.content.setupInstructions.trim() === ""
        ? null
        : state.content.setupInstructions;
    const noSetup = setupInstructions === null;

    if (state.view === "suggestion") {
      return {
        setupInstructions,
        body: state.suggestion
          ? { kind: "suggestion", suggestion: state.suggestion }
          : {
              kind: "empty",
              message: noSetup
                ? "No Setup Instructions, and no Suggestion yet."
                : "No Suggestion yet.",
            },
      };
    }
    return {
      setupInstructions,
      body:
        state.content.animatic.length > 0
          ? { kind: "animatic", lines: state.content.animatic }
          : {
              kind: "empty",
              message: noSetup
                ? "This Video has no Setup Instructions and no Animatic."
                : "This Video has no Animatic.",
            },
    };
  };
}
