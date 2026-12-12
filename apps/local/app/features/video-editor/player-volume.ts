import { useCallback, useMemo } from "react";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { useHydrated } from "./section-review/section-review-context";

const STORAGE_KEY = "video-editor:player-volume";

export interface PlayerVolume {
  level: number;
  muted: boolean;
}

const FULL_VOLUME: PlayerVolume = { level: 1, muted: false };

export const audibleVolume = ({ level, muted }: PlayerVolume): number =>
  muted ? 0 : level;

export const volumeChosen = (level: number): PlayerVolume => ({
  level,
  muted: false,
});

export const muteToggled = (volume: PlayerVolume): PlayerVolume =>
  audibleVolume(volume) > 0
    ? { ...volume, muted: true }
    : { level: volume.level || FULL_VOLUME.level, muted: false };

export const parsePlayerVolume = (raw: string): PlayerVolume => {
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    return FULL_VOLUME;
  }
  if (typeof stored !== "object" || stored === null || !("level" in stored)) {
    return FULL_VOLUME;
  }
  const { level } = stored;
  if (typeof level !== "number" || !(level >= 0 && level <= 1)) {
    return FULL_VOLUME;
  }
  return { level, muted: "muted" in stored && stored.muted === true };
};

export const usePlayerVolume = (): [
  PlayerVolume,
  (next: PlayerVolume) => void,
] => {
  const [raw, setRaw] = useLocalStorage(
    STORAGE_KEY,
    JSON.stringify(FULL_VOLUME)
  );
  const hydrated = useHydrated();
  const volume = useMemo(
    () => (hydrated ? parsePlayerVolume(raw) : FULL_VOLUME),
    [hydrated, raw]
  );
  const onVolume = useCallback(
    (next: PlayerVolume) => setRaw(JSON.stringify(next)),
    [setRaw]
  );
  return [volume, onVolume];
};
