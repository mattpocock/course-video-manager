import { useEffect, useRef } from "react";
import { useRevalidator } from "react-router";
import { useEffectReducer } from "@/hooks/use-effect-reducer";
import { toast } from "@/components/ui/toast";
import {
  createInitialPitchFormState,
  pitchFormReducer,
  selectWaitingSave,
} from "./pitch-form-reducer";
import { after } from "@/packages/clock";
import { postRowSave, StaleWriteRefused } from "@/lib/post-row-save";
import { toastStaleWrite } from "@/lib/stale-write-toast";
import { useFirstRev } from "@/lib/use-first-rev";

/** How long typing must pause before an edit saves. */
const EDIT_PAUSE_MS = 600;
/** How long Saved shows once everything has landed. */
const SAVED_SHOWN_MS = 1200;

const savePitchField = (save: pitchFormReducer.Save, baseRev: number) =>
  postRowSave({
    key: `pitch:${save.pitchId}`,
    baseRev,
    action: `/api/pitches/${save.pitchId}/update`,
    fields: { field: save.field, value: save.value },
    // A save sent as the page is left must still arrive.
    keepalive: true,
  });

/**
 * The Pitch page's effect runner for `pitchFormReducer`. Every save is
 * checked against the Rev the page first loaded, followed through this tab's
 * own saves.
 */
export function usePitchFormReducer(
  fields: pitchFormReducer.Fields,
  rev: number
) {
  const revalidator = useRevalidator();
  const loadedRev = useFirstRev(rev);

  const [state, dispatch] = useEffectReducer<
    pitchFormReducer.State,
    pitchFormReducer.Action,
    pitchFormReducer.Effect
  >(pitchFormReducer, createInitialPitchFormState(fields), {
    "wait-for-edit-pause": (_state, effect, dispatch) => {
      const cancelTimer = after(EDIT_PAUSE_MS, () =>
        dispatch({ type: "edit-pause-elapsed", editId: effect.editId })
      );
      return cancelTimer;
    },
    "save-pitch-field": (_state, effect, dispatch) => {
      savePitchField(effect, loadedRev())
        .then(() => dispatch({ type: "pitch-field-saved" }))
        .catch((error: unknown) =>
          dispatch(
            error instanceof StaleWriteRefused
              ? { type: "pitch-field-save-refused", message: error.message }
              : { type: "pitch-field-save-failed" }
          )
        );
    },
    "reload-pitch": () => {
      void revalidator.revalidate();
    },
    "wait-before-hiding-saved": (_state, effect, dispatch) => {
      const cancelTimer = after(SAVED_SHOWN_MS, () =>
        dispatch({ type: "saved-shown-elapsed", editId: effect.editId })
      );
      return cancelTimer;
    },
    "show-error": (_state, effect) => {
      toast.error(effect.message);
    },
    "show-stale-write": (_state, effect) => {
      toastStaleWrite(effect.message);
    },
  });

  // Bridge: leaving the page. Its pause timer is cleared as it unmounts, so
  // the edit still waiting on it is sent here.
  const stateRef = useRef(state);
  stateRef.current = state;
  const loadedRevRef = useRef(loadedRev);
  loadedRevRef.current = loadedRev;
  useEffect(
    () => () => {
      const waiting = selectWaitingSave(stateRef.current);
      if (!waiting) return;
      savePitchField(waiting, loadedRevRef.current()).catch(
        (error: unknown) => {
          if (error instanceof StaleWriteRefused)
            toastStaleWrite(error.message);
          else toast.error("Couldn't save the Pitch");
        }
      );
    },
    []
  );

  return { state, dispatch };
}
