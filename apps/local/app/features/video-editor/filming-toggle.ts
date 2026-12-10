import type { Dispatch, SetStateAction } from "react";
import { useLocalStorageBoolean } from "@/hooks/use-local-storage";

export const FILMING_STORAGE_KEY = "video-editor:filming";

export const useFilming = (): [boolean, Dispatch<SetStateAction<boolean>>] =>
  useLocalStorageBoolean(FILMING_STORAGE_KEY, false);

export const FILMING_OFF_REFUSAL =
  "Stop the Recording Session before turning Filming off.";

export const requestFilming = (
  current: { filming: boolean; holdsRecordingSession: boolean },
  wanted: boolean
): { filming: boolean; refusal: string | null } => {
  const wouldDropRecordingSession =
    !wanted && current.filming && current.holdsRecordingSession;
  if (wouldDropRecordingSession) {
    return { filming: true, refusal: FILMING_OFF_REFUSAL };
  }
  return { filming: wanted, refusal: null };
};
