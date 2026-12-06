import { useSyncExternalStore } from "react";
import { readStored, writeStored } from "@/hooks/use-local-storage";

export const TELEPROMPTER_VIEWS = ["suggestion", "animatic"] as const;

export type TeleprompterView = (typeof TELEPROMPTER_VIEWS)[number];

export const TELEPROMPTER_VIEW_LABELS: Record<TeleprompterView, string> = {
  suggestion: "Suggestion",
  animatic: "Animatic",
};

export const TELEPROMPTER_VIEW_STORAGE_KEY = "teleprompter:view";

export const DEFAULT_TELEPROMPTER_VIEW: TeleprompterView = "suggestion";

export const parseTeleprompterView = (raw: string | null): TeleprompterView =>
  TELEPROMPTER_VIEWS.find((view) => view === raw) ?? DEFAULT_TELEPROMPTER_VIEW;

export const readTeleprompterView = (): TeleprompterView =>
  parseTeleprompterView(readStored(TELEPROMPTER_VIEW_STORAGE_KEY));

const listeners = new Set<() => void>();

export function chooseTeleprompterView(view: TeleprompterView): void {
  writeStored(TELEPROMPTER_VIEW_STORAGE_KEY, view);
  for (const listener of listeners) listener();
}

export function subscribeTeleprompterView(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === TELEPROMPTER_VIEW_STORAGE_KEY) onChange();
  };
  listeners.add(onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useTeleprompterView(): TeleprompterView {
  return useSyncExternalStore(
    subscribeTeleprompterView,
    readTeleprompterView,
    () => DEFAULT_TELEPROMPTER_VIEW
  );
}
