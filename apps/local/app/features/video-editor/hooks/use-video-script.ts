"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFetcher, useRevalidator } from "react-router";
import { postRowSave, StaleWriteRefused } from "@/lib/post-row-save";
import { toastStaleWrite } from "@/lib/stale-write-toast";
import { toast } from "@/components/ui/toast";
import { pushTeleprompterScript } from "@/lib/teleprompter-window";
import { toWriterContext } from "@/features/article-writer/use-writer-context";
import type { WriterContext } from "@/features/article-writer/writer-engine";
import type { WriterContextData } from "@/services/video-posting-context.server";

type VideoScriptData = {
  script: string | null;
  rev: number;
  writerContext: WriterContextData;
};

/**
 * Load a video's Script + writer context from `/api/videos/$videoId/script`,
 * and persist edits back through the same route's `updateScript` intent. Shared
 * by the editor's inline Script tab ({@link ScriptPanel}) and the fullscreen
 * {@link ScriptWriterModal}, so the two surfaces can't drift.
 *
 * Pass `enabled` false to defer the fetch (the modal only loads once opened, so
 * each open starts from a fresh fetch). `script` reflects a save as soon as it
 * is made, so a preview never flashes stale text while it lands.
 *
 * Saves carry the Rev of the first load (see `rowSaves`): a Script changed
 * elsewhere since is refused with the Stale Write toast, and the editor keeps
 * what was typed.
 */
export function useVideoScript(videoId: string, enabled = true) {
  const dataFetcher = useFetcher<VideoScriptData>();
  const loadedRev = useRef<number | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  if (dataFetcher.data && loadedRev.current === null) {
    loadedRev.current = dataFetcher.data.rev;
  }

  useEffect(() => {
    if (enabled && dataFetcher.state === "idle" && !dataFetcher.data) {
      dataFetcher.load(`/api/videos/${videoId}/script`).catch(() => {
        toast.error("Failed to load the script");
      });
    }
  }, [enabled, videoId, dataFetcher]);

  const context = useMemo<WriterContext | null>(
    () =>
      dataFetcher.data ? toWriterContext(dataFetcher.data.writerContext) : null,
    [dataFetcher.data]
  );

  const saveScript = useCallback(
    (newValue: string) =>
      postRowSave({
        key: `video:${videoId}`,
        baseRev: loadedRev.current ?? dataFetcher.data?.rev ?? 0,
        action: `/api/videos/${videoId}/script`,
        fields: { intent: "updateScript", script: newValue },
      }).catch((error: unknown) => {
        if (error instanceof StaleWriteRefused) toastStaleWrite(error.message);
        throw error;
      }),
    [videoId, dataFetcher.data?.rev]
  );

  const persistScript = useCallback(
    (newValue: string) => {
      setSaved(newValue);
      saveScript(newValue).catch((error: unknown) => {
        if (!(error instanceof StaleWriteRefused)) {
          toast.error("Failed to save the script");
        }
      });
      // Straight onto the glass, without waiting for the save to land and the
      // popup to poll for it. A no-op when no teleprompter is open.
      pushTeleprompterScript(videoId, newValue);
    },
    [saveScript, videoId]
  );

  // The writer's Apply: resolves only on a confirmed save, because local
  // images are removed after it (`useImageUploadJob`).
  const { revalidate } = useRevalidator();
  const applyScript = useCallback(
    async (newValue: string) => {
      await saveScript(newValue);
      setSaved(newValue);
      pushTeleprompterScript(videoId, newValue);
      void revalidate();
    },
    [saveScript, videoId, revalidate]
  );

  const script = saved ?? dataFetcher.data?.script ?? "";

  return {
    /** True once both the script and its writer context have loaded. */
    loaded: dataFetcher.data != null && context != null,
    script,
    context,
    persistScript,
    applyScript,
  };
}
