import { useRevalidator } from "react-router";
import { toast } from "@/components/ui/toast";
import { useEffect, useRef } from "react";
import { every } from "@/packages/clock";

interface UseFocusRevalidateOptions {
  /**
   * Whether to enable focus-based revalidation
   * @default true
   */
  enabled?: boolean;
  /**
   * Optional interval in ms for periodic revalidation
   */
  intervalMs?: number;
  isStale?: () => Promise<boolean>;
}

/**
 * Hook that triggers revalidation when the page is brought into focus.
 * Optionally supports periodic revalidation via interval.
 */
export function useFocusRevalidate(options: UseFocusRevalidateOptions = {}) {
  const { enabled = true, intervalMs, isStale } = options;
  const revalidator = useRevalidator();
  const latestIsStale = useRef(isStale);
  latestIsStale.current = isStale;
  const checking = useRef(false);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const abortController = new AbortController();

    const revalidateNow = () =>
      revalidator.revalidate().catch(() => {
        toast.error("Failed to refresh the page");
      });

    const revalidate = () => {
      const check = latestIsStale.current;
      if (!check) {
        void revalidateNow();
        return;
      }
      if (checking.current) return;
      checking.current = true;
      void check()
        .then((stale) => (stale ? revalidateNow() : undefined))
        .finally(() => {
          checking.current = false;
        });
    };

    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "visible") {
          revalidate();
        }
      },
      {
        signal: abortController.signal,
      }
    );

    let stopTimer: (() => void) | undefined;
    if (intervalMs) {
      stopTimer = every(intervalMs, () => {
        revalidate();
      });
    }

    return () => {
      abortController.abort();
      if (stopTimer) {
        stopTimer();
      }
    };
  }, [enabled, intervalMs, revalidator]);
}
