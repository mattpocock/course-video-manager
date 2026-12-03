import { useEffect, useRef } from "react";
import { useEffectReducer } from "@/hooks/use-effect-reducer";
import { toast } from "@/components/ui/toast";
import { toastStaleWrite } from "@/lib/stale-write-toast";
import {
  postRowSave,
  RowSaveFailed,
  StaleWriteRefused,
} from "@/lib/post-row-save";
import type { PostedPlatforms } from "@/lib/short-status";
import { createShortLinks, generateText } from "./posting-requests";
import {
  createInitialShortsPostingState,
  shortsPostingReducer,
} from "./shorts-posting-reducer";

const queueRoute = (videoId: string) => `/api/videos/${videoId}/posting-queue`;

const staleMessage = (error: unknown) =>
  error instanceof StaleWriteRefused ? error.message : null;

const refusalReason = (error: unknown) =>
  error instanceof RowSaveFailed && error.status === 409
    ? "name-taken"
    : "failed";

/** The Shorts posting modal's effect runner for `shortsPostingReducer`. */
export function useShortsPostingReducer({
  open,
  onOpenChange,
  onQueued,
  videoId,
  videoTitle,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onQueued?: (videoId: string) => void;
  videoId: string;
  videoTitle: string;
}) {
  const loadedRev = useRef(0);
  const [state, dispatch] = useEffectReducer<
    shortsPostingReducer.State,
    shortsPostingReducer.Action,
    shortsPostingReducer.Effect
  >(shortsPostingReducer, () => createInitialShortsPostingState(videoTitle), {
    "generate-text": (_state, effect, dispatch) => {
      generateText(effect.request)
        .then((text) =>
          dispatch({ type: "text-generated", field: effect.field, text })
        )
        .catch(() =>
          dispatch({ type: "text-generation-failed", field: effect.field })
        );
    },
    "load-posted-status": (_state, effect, dispatch) => {
      let cancelled = false;
      fetch(`/api/videos/${effect.videoId}/posted-status`)
        .then((res) => (res.ok ? res.json() : null))
        .then((postedStatus: PostedPlatforms | null) => {
          if (!cancelled && postedStatus) {
            dispatch({
              type: "posted-status-loaded",
              videoId: effect.videoId,
              postedStatus,
            });
          }
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    },
    "load-queue-preview": (_state, effect, dispatch) => {
      fetch(`/api/videos/${effect.videoId}/posting-queue`)
        .then(async (res) => {
          if (!res.ok) throw new Error("Failed to load the Posting Queue");
          const { rev, ...preview } = (await res.json()) as {
            description: string;
            rev: number;
            verdict: shortsPostingReducer.Verdict;
          };
          loadedRev.current = rev;
          dispatch({
            type: "queue-preview-loaded",
            videoId: effect.videoId,
            ...preview,
          });
        })
        .catch(() =>
          dispatch({ type: "queue-preview-failed", videoId: effect.videoId })
        );
    },
    "rename-short": (_state, effect, dispatch) => {
      postRowSave({
        key: `video:${effect.videoId}`,
        baseRev: loadedRev.current,
        action: `/api/videos/${effect.videoId}/rename`,
        fields: { name: effect.name },
      })
        .then(() =>
          dispatch({ type: "short-renamed", videoId: effect.videoId })
        )
        .catch((error: unknown) => {
          const message = staleMessage(error);
          if (message !== null) {
            dispatch({
              type: "rename-refused",
              reason: "stale-write",
              message,
            });
            return;
          }
          dispatch({ type: "rename-refused", reason: refusalReason(error) });
        });
    },
    "save-description": (_state, effect, dispatch) => {
      postRowSave({
        key: `video:${effect.videoId}`,
        baseRev: loadedRev.current,
        action: queueRoute(effect.videoId),
        json: { intent: "save-description", description: effect.description },
      })
        .then(() =>
          dispatch({
            type: "description-saved",
            videoId: effect.videoId,
            description: effect.description,
          })
        )
        .catch((error: unknown) => {
          const message = staleMessage(error);
          dispatch(
            message === null
              ? { type: "description-save-failed" }
              : {
                  type: "description-save-failed",
                  reason: "stale-write",
                  message,
                }
          );
        });
    },
    "add-to-posting-queue": (_state, effect, dispatch) => {
      postRowSave({
        key: `video:${effect.videoId}`,
        baseRev: loadedRev.current,
        action: queueRoute(effect.videoId),
        json: {
          intent: "add",
          title: effect.title,
          description: effect.description,
        },
      })
        .then((answer) =>
          dispatch({
            type: "add-to-queue-answered",
            videoId: effect.videoId,
            verdict: answer.verdict as shortsPostingReducer.Verdict,
          })
        )
        .catch((error: unknown) => {
          const message = staleMessage(error);
          dispatch(
            message === null
              ? { type: "add-to-queue-failed", reason: refusalReason(error) }
              : { type: "add-to-queue-failed", reason: "stale-write", message }
          );
        });
    },
    "close-modal": () => {
      onOpenChange(false);
    },
    "report-queued": (_state, effect) => {
      onQueued?.(effect.videoId);
    },
    "create-short-links": (_state, effect, dispatch) => {
      createShortLinks(effect.urls, effect.linkDescription)
        .then((links) => dispatch({ type: "short-links-created", links }))
        .catch(() => dispatch({ type: "short-links-failed" }));
    },
    "show-toast": (_state, effect) => {
      toast(effect.title, { description: effect.description });
    },
    "show-error": (_state, effect) => {
      toast.error(effect.title);
    },
    "show-stale-write": (_state, effect) => {
      toastStaleWrite(effect.message);
    },
  });

  // Bridges: the modal opening, and the Short's title as the page has it.
  useEffect(() => {
    if (open) dispatch({ type: "modal-opened", videoId });
    else dispatch({ type: "modal-closed" });
  }, [dispatch, open, videoId]);

  useEffect(() => {
    dispatch({ type: "video-title-loaded", videoTitle });
  }, [dispatch, videoTitle]);

  return { state, dispatch };
}
