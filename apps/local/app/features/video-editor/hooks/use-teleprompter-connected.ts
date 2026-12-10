/**
 * Is a teleprompter popup attached to this editor? See `usePopupOpen`. Never
 * while not `enabled` (the Filming toggle, #2949).
 */
import { teleprompterChannel } from "@/lib/teleprompter-protocol";
import { usePopupOpen } from "./use-popup-open";

export function useTeleprompterConnected(enabled: boolean): boolean {
  return usePopupOpen(teleprompterChannel, enabled);
}
