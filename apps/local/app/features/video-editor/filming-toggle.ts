import { type Dispatch, type SetStateAction, useEffect } from "react";
import { readStored, useLocalStorageBoolean } from "@/hooks/use-local-storage";

export const FILMING_STORAGE_KEY = "video-editor:filming";

export const FILMING_CHANGED_EVENT = "cvm:filming-changed";

export const readFilming = (): boolean =>
  readStored(FILMING_STORAGE_KEY) === "true";

export const useFilming = (): [boolean, Dispatch<SetStateAction<boolean>>] => {
  const [filming, setFilming] = useLocalStorageBoolean(
    FILMING_STORAGE_KEY,
    false
  );
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent<boolean>(FILMING_CHANGED_EVENT, { detail: filming })
    );
  }, [filming]);
  return [filming, setFilming];
};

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
