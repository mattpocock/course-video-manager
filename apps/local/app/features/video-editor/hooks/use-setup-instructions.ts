"use client";

import { useCallback, useEffect, useState } from "react";
import { useFetcher } from "react-router";
import { postRowSave } from "@/lib/post-row-save";
import { toastSaveFailed } from "@/lib/stale-write-toast";
import { useFirstRev } from "@/lib/use-first-rev";
import { toastError } from "@/components/ui/toast";
import { teleprompterChannel } from "@/lib/teleprompter-protocol";

const setupInstructionsRoute = (videoId: string) =>
  `/api/videos/${videoId}/setup-instructions`;

export const saveSetupInstructions = (opts: {
  videoId: string;
  baseRev: number;
  setupInstructions: string;
}) =>
  postRowSave({
    key: `video:${opts.videoId}`,
    baseRev: opts.baseRev,
    action: setupInstructionsRoute(opts.videoId),
    fields: {
      intent: "updateSetupInstructions",
      setupInstructions: opts.setupInstructions,
    },
  }).catch(toastSaveFailed("Failed to save the Setup Instructions"));

type SetupInstructionsData = {
  setupInstructions: string | null;
  oldScript: string | null;
  rev: number;
};

export function useSetupInstructions(videoId: string) {
  const dataFetcher = useFetcher<SetupInstructionsData>();
  const firstRev = useFirstRev(dataFetcher.data?.rev);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (dataFetcher.state === "idle" && !dataFetcher.data) {
      dataFetcher
        .load(setupInstructionsRoute(videoId))
        .catch((error: unknown) =>
          toastError(error, "Failed to load the Setup Instructions")
        );
    }
  }, [videoId, dataFetcher]);

  const persistSetupInstructions = useCallback(
    (newValue: string) => {
      setSaved(newValue);
      void saveSetupInstructions({
        videoId,
        baseRev: firstRev(),
        setupInstructions: newValue,
      }).then(() =>
        teleprompterChannel.sendToChild({ type: "contentChanged", videoId })
      );
    },
    [videoId, firstRev]
  );

  return {
    loaded: dataFetcher.data != null,
    setupInstructions: saved ?? dataFetcher.data?.setupInstructions ?? "",
    oldScript: dataFetcher.data?.oldScript || null,
    persistSetupInstructions,
  };
}
