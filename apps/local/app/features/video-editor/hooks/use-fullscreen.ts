import { useCallback, useSyncExternalStore, type RefObject } from "react";
import { log } from "@/packages/log";

const onFullscreenChange = (notify: () => void) => {
  document.addEventListener("fullscreenchange", notify);
  return () => document.removeEventListener("fullscreenchange", notify);
};

export const useFullscreen = (
  ref: RefObject<HTMLElement | null>
): { isFullscreen: boolean; toggleFullscreen: () => void } => {
  const isFullscreen = useSyncExternalStore(
    onFullscreenChange,
    () => ref.current !== null && document.fullscreenElement === ref.current,
    () => false
  );
  const toggleFullscreen = useCallback(() => {
    const change = document.fullscreenElement
      ? document.exitFullscreen()
      : ref.current?.requestFullscreen();
    change?.catch((error: unknown) =>
      log.error("The player could not change fullscreen", error)
    );
  }, [ref]);
  return { isFullscreen, toggleFullscreen };
};
