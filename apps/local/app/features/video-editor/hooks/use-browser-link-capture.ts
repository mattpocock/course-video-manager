import { STREAM_DECK_HUB_URL } from "@/lib/live-channels";
import { useEffect } from "react";
import { browserEventMessageSchema } from "stream-deck-forwarder/stream-deck-forwarder-types";
import type { BrowserLinkEvent } from "@/lib/clip-web-link";

/**
 * Subscribes to the forwarder hub (ws://localhost:5172) and forwards browser
 * link-capture events from the Chrome extension to `onEvent`.
 *
 * The extension is a dumb tap that emits `browser-focus` / `browser-url`; this
 * hook simply parses them (stamped with the extension's `ts`) and hands them to
 * the caller, which dispatches them into the clip reducer. All folding and
 * per-clip accumulation lives in the reducer — this hook holds no state.
 *
 * Non-browser messages on the hub (Stream Deck actions) are ignored. The socket
 * is best-effort: if the hub is down there is simply no capture, and the socket
 * is closed on unmount. Only while `enabled` (the Filming toggle, #2949).
 */
export function useBrowserLinkCapture(
  enabled: boolean,
  onEvent: (event: BrowserLinkEvent) => void
) {
  useEffect(() => {
    if (!enabled) return;
    const socket = new WebSocket(STREAM_DECK_HUB_URL);
    socket.addEventListener("message", (event) => {
      let json: unknown;
      try {
        json = JSON.parse(event.data);
      } catch {
        return;
      }
      const parsed = browserEventMessageSchema.safeParse(json);
      if (!parsed.success) return;
      onEvent(parsed.data);
    });
    return () => {
      socket.close();
    };
    // Opened once per enabling, capturing `onEvent` then: callers pass a
    // stable dispatch, so we intentionally do not re-subscribe on identity.
  }, [enabled]);
}
