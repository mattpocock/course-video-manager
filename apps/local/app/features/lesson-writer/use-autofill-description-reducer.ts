import { useEffect } from "react";
import { useRevalidator } from "react-router";
import { useEffectReducer } from "@/hooks/use-effect-reducer";
import { toast } from "@/components/ui/toast";
import { postRowSave, StaleWriteRefused } from "@/lib/post-row-save";
import { toastStaleWrite } from "@/lib/stale-write-toast";
import {
  autofillDescriptionReducer,
  createInitialAutofillDescriptionState,
} from "./autofill-description-reducer";

/**
 * The SEO Description modal's effect runner for `autofillDescriptionReducer`.
 * Save carries the Rev the description was loaded at, and the page
 * revalidates once it lands.
 */
export function useAutofillDescriptionReducer(props: {
  videoId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { revalidate } = useRevalidator();

  const [state, dispatch] = useEffectReducer<
    autofillDescriptionReducer.State,
    autofillDescriptionReducer.Action,
    autofillDescriptionReducer.Effect
  >(autofillDescriptionReducer, createInitialAutofillDescriptionState(), {
    "load-lesson-writer-data": (_state, effect, dispatch) => {
      fetch(`/api/videos/${effect.videoId}/lesson-writer`)
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = (await res.json()) as {
            description: string | null;
            body: string | null;
            rev: number;
          };
          dispatch({
            type: "lesson-writer-data-loaded",
            videoId: effect.videoId,
            description: data.description,
            body: data.body,
            rev: data.rev,
          });
        })
        .catch(() => dispatch({ type: "lesson-writer-data-load-failed" }));
    },
    "autofill-description": (_state, effect, dispatch) => {
      fetch(`/api/videos/${effect.videoId}/autofill-description`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      })
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = (await res.json()) as { text?: string; error?: string };
          dispatch(
            data.text != null
              ? { type: "autofill-succeeded", text: data.text }
              : {
                  type: "autofill-failed",
                  error: data.error ?? AUTOFILL_FAILED,
                }
          );
        })
        .catch(() =>
          dispatch({ type: "autofill-failed", error: AUTOFILL_FAILED })
        );
    },
    "save-description": (_state, effect, dispatch) => {
      postRowSave({
        key: `video:${effect.videoId}`,
        baseRev: effect.expectedRev,
        action: `/api/videos/${effect.videoId}/lesson-writer`,
        fields: {
          intent: "updateDescription",
          description: effect.description,
        },
      })
        .then(() => {
          dispatch({ type: "description-saved" });
          void revalidate();
        })
        .catch((error: unknown) =>
          dispatch({
            type: "description-save-refused",
            staleWrite:
              error instanceof StaleWriteRefused ? error.message : null,
          })
        );
    },
    "show-stale-write": (_state, effect) => {
      toastStaleWrite(effect.message);
    },
    "show-error": (_state, effect) => {
      toast.error(effect.title);
    },
    "close-modal": () => {
      props.onOpenChange(false);
    },
  });

  // Bridge: the modal opening.
  useEffect(() => {
    if (props.open) dispatch({ type: "modal-opened", videoId: props.videoId });
  }, [dispatch, props.open, props.videoId]);

  return { state, dispatch };
}

const AUTOFILL_FAILED = "Autofill failed. Try again.";
