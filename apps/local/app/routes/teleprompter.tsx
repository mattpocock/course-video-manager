/**
 * The teleprompter window, on an Elgato Prompter, following whatever the Video
 * Editor has open: the Video's Setup Instructions pinned at the top, and below
 * them the Suggestion (the default view) or the whole timeline, open at the
 * insertion point.
 *
 * A top-level flat route (no `_app.` prefix) so it renders bare with no
 * sidebar, exactly like `diagram-playground.*`.
 *
 * There is no videoId in the URL and no picker, by design: the window shows
 * whatever the Video Editor currently has open, learned over BroadcastChannel,
 * and shows an empty state when the editor has nothing. That means no loader —
 * the server doesn't know which video this is until the editor says so.
 *
 * All of the state lives in `teleprompterSession`, so what's left here is
 * plumbing: subscribe, poll, dispatch.
 */
import { useEffect, useReducer, useRef } from "react";
import { teleprompterChannel } from "@/lib/teleprompter-protocol";
import { CaptureIndicator } from "@/features/teleprompter/capture-indicator";
import { TeleprompterGlass } from "@/features/teleprompter/teleprompter-glass";
import { TeleprompterViewSwitch } from "@/features/teleprompter/teleprompter-view-switch";
import { teleprompterSession } from "@/features/teleprompter/teleprompter-session";
import {
  readTeleprompterView,
  subscribeTeleprompterView,
} from "@/features/teleprompter/teleprompter-view";
import { SessionMarks } from "@/features/teleprompter/session-marks";
import { LatestTranscript } from "@/features/teleprompter/latest-transcript";
import { VideoLength } from "@/features/teleprompter/video-length";
import { NO_TOASTS } from "@/lib/route-toasts";
import type { Route } from "./+types/teleprompter";
import { every, nowMs } from "@/packages/clock";
import { BranchBar } from "@/features/branch-bar/branch-bar";

const PING_INTERVAL_MS = 2000;
const POLL_INTERVAL_MS = 3000;

export const handle = NO_TOASTS;

export const meta: Route.MetaFunction = () => [{ title: "Teleprompter" }];

export default function Teleprompter() {
  const [state, dispatch] = useReducer(
    teleprompterSession.reducer,
    teleprompterSession.initialState
  );
  const { videoId, insertionAnchorId, latestTranscript } = state;

  useEffect(() => {
    const sync = () =>
      dispatch({ type: "view-chosen", view: readTeleprompterView() });
    sync();
    return subscribeTeleprompterView(sync);
  }, []);

  // --- Editor sync: the only way this window learns anything --------------
  // The editor *pushes*; the heartbeat below is liveness only. `hello` goes out
  // alongside the ping while we believe nobody is attached, which covers both
  // join orders (popup first, or editor first) and re-syncs after the editor
  // reloads — and stops the moment we're attached, so a running editor isn't
  // answering questions every two seconds.
  const connectedRef = useRef(false);
  connectedRef.current = state.editorConnected;

  useEffect(() => {
    const unsub = teleprompterChannel.subscribeChild((msg) => {
      if (msg.type === "editorState") {
        dispatch({
          type: "editor-state",
          videoId: msg.videoId,
          capture: msg.capture,
          marks: msg.marks,
          markClipIds: msg.markClipIds,
          playingClipId: msg.playingClipId,
          latestTranscript: msg.latestTranscript,
          videoLengthSeconds: msg.videoLengthSeconds,
          suggestion: msg.suggestion,
          suggestionId: msg.suggestionId,
          suggestionPreviousClips: msg.suggestionPreviousClips,
          insertionAnchorId: msg.insertionAnchorId,
          at: nowMs(),
        });
      } else if (msg.type === "pong") {
        // A pong that revives a lapsed connection carries nothing, and the
        // lapse wiped the marks, transcript and length — so ask again, or they
        // stay blank until something in the editor happens to change.
        if (!connectedRef.current)
          teleprompterChannel.sendToParent({ type: "hello" });
        dispatch({ type: "editor-alive", at: nowMs() });
      } else if (msg.type === "editorDisconnected") {
        dispatch({ type: "editor-disconnected" });
      } else if (msg.type === "contentChanged") {
        refetch.current();
      }
    });

    const knock = () => {
      teleprompterChannel.sendToParent({ type: "ping" });
      if (!connectedRef.current)
        teleprompterChannel.sendToParent({ type: "hello" });
    };

    knock();
    const stopHeartbeat = every(PING_INTERVAL_MS, () => {
      knock();
      dispatch({ type: "liveness-checked", at: nowMs() });
    });

    return () => {
      stopHeartbeat();
      unsub();
    };
  }, []);

  // --- Content polling -----------------------------------------------------
  // A plain fetch rather than a loader revalidation, so a poll that returns
  // identical text doesn't re-render and reset reading position mid-take.
  const refetch = useRef<() => void>(() => {});
  useEffect(() => {
    if (!videoId) {
      refetch.current = () => {};
      return;
    }
    let cancelled = false;

    const load = async () => {
      try {
        const res = await fetch(`/api/teleprompter/${videoId}/content`);
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as teleprompterSession.Content;
        if (cancelled) return;
        dispatch({
          type: "content-fetched",
          videoId,
          content: json,
          at: nowMs(),
        });
      } catch {
        // Dev server restarting — the next tick picks it up.
      }
    };

    refetch.current = load;
    load();
    const stopLoad = every(POLL_INTERVAL_MS, load);
    return () => {
      cancelled = true;
      stopLoad();
    };
  }, [videoId]);

  useEffect(() => {
    refetch.current();
  }, [insertionAnchorId, latestTranscript]);

  const glass = teleprompterSession.glass(state);

  return (
    <div className="fixed inset-0 select-none overflow-hidden bg-black">
      {videoId && (
        <BranchBar
          address={{ kind: "video", videoId }}
          switcher={false}
          className="dark absolute inset-x-0 top-0 z-10 opacity-80"
        />
      )}
      <CaptureIndicator
        status={state.capture}
        editorConnected={state.editorConnected}
      />

      {state.editorConnected && (
        <VideoLength seconds={state.videoLengthSeconds} />
      )}

      {/*
        Always mounted: with no session under way it draws nothing at all, so
        the glass is unchanged until you press record.
      */}
      {state.editorConnected && (
        <SessionMarks
          marks={state.marks}
          clipIds={state.markClipIds}
          playingClipId={state.playingClipId}
          // The editor decides play or pause, and the answer comes back as
          // `playingClipId` on its next push: the glass holds no opinion.
          onMarkClicked={(clipId) =>
            teleprompterChannel.sendToParent({
              type: "clipMarkClicked",
              clipId,
            })
          }
        />
      )}

      {/* Not over a suggestion: its glass already shows the last Clips. */}
      {state.editorConnected && glass.body.kind !== "suggestion" && (
        <LatestTranscript text={latestTranscript} />
      )}

      <TeleprompterViewSwitch view={state.view} />

      <TeleprompterGlass glass={glass} />
    </div>
  );
}
