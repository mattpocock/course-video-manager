import { useEffect } from "react";
import { useLocation, useMatches } from "react-router";
import {
  FILMING_CHANGED_EVENT,
  readFilming,
} from "@/features/video-editor/filming-toggle";
import { useEffectStore } from "@/hooks/effect-store";
import { after, nowMs } from "@/packages/clock";
import { httpRequest } from "@/packages/http";
import {
  activeTimeReducer,
  createInitialActiveTimeState,
  spansToSend,
  type activeTimeReducer as tracker,
} from "./active-time-reducer";
import { routePattern } from "./route-pattern";

const ACTIVE_TIME_URL = "/api/active-time";
const INTERACTION_EVENTS = [
  "pointerdown",
  "pointermove",
  "keydown",
  "wheel",
  "scroll",
] as const;
const MEDIA_EVENTS = ["play", "playing", "pause", "ended", "emptied"] as const;
const INTERACTION_THROTTLE_MS = 1000;

const pageId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

const send = async (flush: Extract<tracker.Effect, { type: "flush" }>) => {
  const body = JSON.stringify({ spans: spansToSend(flush) });
  if (flush.transport === "beacon") {
    if (!navigator.sendBeacon(ACTIVE_TIME_URL, body)) {
      throw new Error("The browser refused the Active Time beacon");
    }
    return;
  }
  const response = await httpRequest(ACTIVE_TIME_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
  });
  if (!response.ok) {
    throw new Error(`Active Time send failed: ${response.status}`);
  }
};

const attending = () =>
  document.visibilityState === "visible" && document.hasFocus();

const mediaPlaying = () =>
  [...document.querySelectorAll("video, audio")].some(
    (media) =>
      media instanceof HTMLMediaElement && !media.paused && !media.ended
  );

export function useActiveTime() {
  const { pathname } = useLocation();
  const leaf = useMatches().at(-1);
  const route = routePattern(leaf?.id ?? "root");
  const store = useEffectStore(
    activeTimeReducer,
    () => createInitialActiveTimeState(pageId()),
    {
      "wait-for-idle": (_state, effect, dispatch) =>
        after(effect.ms, () => dispatch({ type: "idle-elapsed", at: nowMs() })),
      "wait-for-heartbeat": (_state, effect, dispatch) =>
        after(effect.ms, () =>
          dispatch({ type: "heartbeat-elapsed", at: nowMs() })
        ),
      flush: (_state, effect, dispatch) => {
        send(effect).then(
          () => dispatch({ type: "send-succeeded", spans: effect.spans }),
          () => dispatch({ type: "send-failed" })
        );
      },
    }
  );
  const { dispatch } = store;

  useEffect(() => {
    dispatch({ type: "route-changed", pathname, route, at: nowMs() });
  }, [dispatch, pathname, route]);

  useEffect(() => {
    const filmingChanged = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      if (typeof event.detail !== "boolean") return;
      dispatch({ type: "filming-changed", filming: event.detail, at: nowMs() });
    };
    window.addEventListener(FILMING_CHANGED_EVENT, filmingChanged);
    const filmingAtLoad = readFilming();
    dispatch({ type: "filming-changed", filming: filmingAtLoad, at: nowMs() });
    return () =>
      window.removeEventListener(FILMING_CHANGED_EVENT, filmingChanged);
  }, [dispatch]);

  useEffect(() => {
    let lastInteraction = -Infinity;
    const interacted = () => {
      const at = nowMs();
      if (at - lastInteraction < INTERACTION_THROTTLE_MS) return;
      lastInteraction = at;
      dispatch({ type: "interacted", at });
    };
    const attentionChanged = () =>
      dispatch({
        type: attending() ? "window-focused" : "window-left",
        at: nowMs(),
      });
    const playbackChanged = () =>
      dispatch({
        type: "playback-changed",
        playing: mediaPlaying(),
        at: nowMs(),
      });
    const pageHidden = () => dispatch({ type: "page-hidden", at: nowMs() });
    const listen = { capture: true, passive: true } as const;

    for (const type of INTERACTION_EVENTS) {
      document.addEventListener(type, interacted, listen);
    }
    for (const type of MEDIA_EVENTS) {
      document.addEventListener(type, playbackChanged, listen);
    }
    window.addEventListener("focus", attentionChanged);
    window.addEventListener("blur", attentionChanged);
    document.addEventListener("visibilitychange", attentionChanged);
    window.addEventListener("pagehide", pageHidden);
    attentionChanged();
    playbackChanged();

    return () => {
      for (const type of INTERACTION_EVENTS) {
        document.removeEventListener(type, interacted, listen);
      }
      for (const type of MEDIA_EVENTS) {
        document.removeEventListener(type, playbackChanged, listen);
      }
      window.removeEventListener("focus", attentionChanged);
      window.removeEventListener("blur", attentionChanged);
      document.removeEventListener("visibilitychange", attentionChanged);
      window.removeEventListener("pagehide", pageHidden);
      pageHidden();
    };
  }, [dispatch]);
}
