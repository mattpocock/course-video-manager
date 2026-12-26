import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useEffectReducer } from "@/hooks/use-effect-reducer";
import {
  useEffectStore,
  useSelector,
  type EffectStore,
} from "@/hooks/effect-store";
import type { Scene } from "@/packages/scene-layout";
import type { MicEq } from "@cvm/core/features/videos/recorder";
import {
  resolveVideoFormat,
  type VideoFormat,
} from "@/features/videos/video-format";
import type { SilenceLength } from "@/silence-detection-constants";
import type {
  ClipReducerAction,
  FrontendId,
  MicOffsetRefusal,
} from "./clip-state-reducer.types";
import {
  createInitialCvmRecorderState,
  cvmRecorderReducer,
  followedOnLeave,
  holdsRecordingSession,
  isCvmRecorderRecording,
} from "./cvm-recorder-reducer";
import {
  createInitialRecorderAttentionState,
  holdsRecorder,
  recorderAttentionReducer,
} from "./recorder-attention-reducer";
import type { InsertionPoint } from "@/services/clip-service";
import { useStopRecordingOnLeave } from "./use-stop-recording-on-leave";
import { cvmRecorderTakeSaver } from "./cvm-recorder-take-saver";
import type { TakeSaver } from "./take-saver";
import {
  CVM_RECORDER_MESSAGE_TYPES,
  type CvmRecorderMessage,
  type PlacedTake,
} from "./cvm-recorder-wire";
import type { RecorderCapture } from "./recorder-capture";
import { toFrontendSpeechDetectorState } from "./speech-detector-reducer";
import { log } from "@/packages/log";
import { toast } from "@/components/ui/toast";
import { after } from "@/packages/clock";

export type CvmRecorderStore = EffectStore<
  cvmRecorderReducer.State,
  cvmRecorderReducer.Action
>;

/**
 * What the editor's CVM recorder controls show and do. The same object for
 * the visit while `micOffsetRefusal` holds: read the recorder through
 * `store` with a selector (`useCvmRecorderSelector`), so a component
 * re-renders only when what it shows changes.
 */
export type CvmRecorderControls = {
  store: CvmRecorderStore;
  saveTakes: TakeSaver;
  onWakeSpacedesk: () => void;
  onStop: () => void;
  onDismissAlert: () => void;
  /** Hides the frames-lost alert until a Clip loses more frames. */
  onDismissFramesLost: () => void;
  onRetryCamera: () => void;
  /** Set (or, with null, clear) a saved CVM-recorder Clip's Scene Override. */
  onSetSceneOverride: (clipId: FrontendId, sceneOverride: Scene | null) => void;
  /** The Mic Settings dialog was saved on a CVM-recorder Clip. */
  onSubmitMicSettings: (
    clipId: FrontendId,
    settings: { micOffsetMs: number; micEq: MicEq }
  ) => void;
  /** A refused mic offset the Mic Settings dialog reopens to explain. */
  micOffsetRefusal: MicOffsetRefusal | null;
  onDismissMicOffsetRefusal: () => void;
};

const answer = async (response: Response) => {
  if (!response.ok) throw new Error(await response.text());
};

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * Hears a Video's `CvmRecorderMessage`s from `GET /api/videos/:id/recorder/
 * events` while `enabled`. Listening is what opens the recorder (and the Cam
 * Link) for that Video. The editor and the thumbnail camera both listen
 * through here.
 *
 * It stops listening once the window has gone unfocused for
 * `RECORDER_AWAY_MS`, unless `recording`, and listens again when focus comes
 * back (`recorder-attention-reducer.ts`, #2383).
 */
export const useRecorderEvents = (
  videoId: string,
  enabled: boolean,
  recording: boolean,
  onMessage: (message: CvmRecorderMessage) => void
) => {
  const listener = useRef(onMessage);
  listener.current = onMessage;
  const [attention, dispatch] = useEffectReducer(
    recorderAttentionReducer,
    createInitialRecorderAttentionState,
    {
      "wait-while-away": (_state, effect, dispatch) => {
        const cancelTimer = after(effect.ms, () =>
          dispatch({ type: "away-time-elapsed" })
        );
        return cancelTimer;
      },
    }
  );
  const listening = enabled && holdsRecorder(attention);

  // Bridges the window's focus in.
  useEffect(() => {
    const report = () =>
      dispatch({
        type:
          document.visibilityState === "visible" && document.hasFocus()
            ? "window-focused"
            : "window-left",
      });
    report();
    window.addEventListener("focus", report);
    window.addEventListener("blur", report);
    document.addEventListener("visibilitychange", report);
    return () => {
      window.removeEventListener("focus", report);
      window.removeEventListener("blur", report);
      document.removeEventListener("visibilitychange", report);
    };
  }, [dispatch]);

  // Bridges whether a Recording Session holds the recorder in.
  useEffect(() => {
    dispatch({ type: "recording-heard", recording });
  }, [recording, dispatch]);

  useEffect(() => {
    if (!listening) return;
    const source = new EventSource(`/api/videos/${videoId}/recorder/events`);
    for (const type of CVM_RECORDER_MESSAGE_TYPES) {
      source.addEventListener(type, (event) => {
        listener.current(JSON.parse(event.data) as CvmRecorderMessage);
      });
    }
    return () => source.close();
  }, [videoId, listening]);
};

/**
 * The effect runner for `cvmRecorderReducer`, and the bridge from the app
 * server's recorder events (`GET /api/videos/:id/recorder/events`) into it.
 * Its clip effects are the clip reducer's recording events (ADR 0044, mattpocock/personal-wiki#1023). Its
 * listening is what opens the recorder (and the Cam Link) for the Video.
 *
 * The recorder lives in a store (`hooks/effect-store.ts`), and the editor
 * subscribes only to the slices it needs here: the Recording Session to hand
 * back on leave, whether one holds the recorder, and what a take is doing
 * (`capture`). Everything else reads its own slice.
 */
export const useCvmRecorder = (o: {
  /** The Video: a Short opens the recorder, and draws, in the Short layout. */
  video: { id: string; format: string };
  filming: boolean;
  silenceLength: SilenceLength;
  clipDispatch: (action: ClipReducerAction) => void;
  /** A Take shows as an Optimistic Clip; its audio window closes. */
  onNewClipOptimisticallyAdded: (take: {
    scene: null;
    profile: null;
    soundDetectionId: string;
  }) => void;
  onClipAudioWindowClosed: () => void;
  micOffsetRefusal: MicOffsetRefusal | null;
  /**
   * Where the editor would put a Clip now. Read as the editor goes away, so
   * the take it leaves mid-way is placed there.
   */
  insertionPoint: () => InsertionPoint;
}): { controls: CvmRecorderControls; capture: RecorderCapture } => {
  // The editor's latest callbacks, for the effect handlers and the controls
  // alike: updated after each commit, before any effect of it runs.
  const editor = useRef(o);
  useLayoutEffect(() => {
    editor.current = o;
  });
  const videoId = o.video.id;
  const format: VideoFormat = resolveVideoFormat(o.video.format);
  const saver = useMemo(
    () =>
      cvmRecorderTakeSaver({
        placeTake: async (recordingSessionId, insertionPoint) => {
          const response = await fetch(
            `/api/videos/${videoId}/recorder/place-take`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ recordingSessionId, insertionPoint }),
            }
          );
          if (!response.ok) throw new Error(await response.text());
          return (await response.json()) as PlacedTake;
        },
      }),
    [videoId]
  );
  const store = useEffectStore(
    cvmRecorderReducer,
    () => createInitialCvmRecorderState(format),
    {
      "send-silence-length": (_state, effect) => {
        fetch(`/api/videos/${videoId}/recorder/silence-length`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ silenceLength: effect.silenceLength }),
        })
          .then(answer)
          .catch((error: unknown) =>
            // Not fatal: only a Stream Deck Record needs it, and says so.
            log.error("Could not tell the recorder the Silence Length", error)
          );
      },
      "start-session": (_state, effect) => {
        editor.current.clipDispatch({
          type: "recording-started",
          outputPath: effect.recordingSessionId,
          silenceLength: effect.silenceLength,
        });
      },
      "stop-session": () => {
        editor.current.clipDispatch({ type: "recording-stopped" });
      },
      "start-take": (_state, effect) => {
        editor.current.onNewClipOptimisticallyAdded({
          scene: null,
          profile: null,
          soundDetectionId: effect.soundDetectionId,
        });
      },
      "close-take-window": () => {
        editor.current.onClipAudioWindowClosed();
      },
      "place-take": (_state, effect) => {
        saver.takeEnded(effect.recordingSessionId);
      },
      "show-saved-clips": (_state, effect) => {
        editor.current.clipDispatch({
          type: "new-database-clips",
          clips: effect.clips,
          outputPath: effect.recordingSessionId,
          transcriptionJobId: effect.transcriptionJobId,
        });
      },
      "retry-camera": (_state, _effect, dispatch) => {
        fetch(`/api/videos/${videoId}/recorder/retry-camera`, {
          method: "POST",
        })
          .then(answer)
          .catch((error: unknown) =>
            dispatch({ type: "retry-camera-failed", message: messageOf(error) })
          );
      },
      "retry-screen": (_state, _effect, dispatch) => {
        fetch(`/api/videos/${videoId}/recorder/retry-screen`, {
          method: "POST",
        })
          .then(answer)
          .catch((error: unknown) =>
            dispatch({ type: "retry-screen-failed", message: messageOf(error) })
          );
      },
      "log-unexpected": (_state, effect) => {
        log.warn(effect.message);
      },
      "stop-recording": (_state, _effect, dispatch) => {
        fetch(`/api/videos/${videoId}/recorder/stop`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        })
          .then(answer)
          .catch((error: unknown) =>
            dispatch({
              type: "stop-recording-failed",
              message: messageOf(error),
            })
          );
      },
    }
  );

  const { dispatch } = store;
  const following = useSelector(store, followedOnLeave);
  const holds = useSelector(store, holdsRecordingSession);
  const isRecording = useSelector(store, isCvmRecorderRecording);
  const speech = useSelector(store, (state) => state.speech);

  // Bridges the editor's Silence Length (a localStorage choice) in.
  useEffect(() => {
    dispatch({
      type: "silence-length-chosen",
      silenceLength: o.silenceLength,
    });
  }, [o.silenceLength, dispatch]);

  useStopRecordingOnLeave(
    following,
    (recordingSessionId) => {
      let insertionPoint: InsertionPoint | null = null;
      try {
        insertionPoint = o.insertionPoint();
      } catch (error) {
        // Not lost: unplaced, the app server saves it after the Video's last item.
        log.error("Could not say where the last take goes", error);
      }
      fetch(`/api/videos/${videoId}/recorder/stop`, {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          insertionPoint && {
            editorLeft: { recordingSessionId, insertionPoint },
          }
        ),
      }).catch(() => {
        // The next page's Attaching stops it.
      });
    },
    o.filming
  );

  useRecorderEvents(videoId, o.filming, holds, (message) => {
    if (message.type === "recorder-failed" && message.toast)
      toast.error(message.message);
    dispatch({ type: "recorder-message-heard", message });
  });

  const micOffsetRefusal = o.micOffsetRefusal;
  const controls = useMemo(
    (): CvmRecorderControls => ({
      store,
      saveTakes: saver.saveTakes,
      onWakeSpacedesk: () => dispatch({ type: "press-wake-spacedesk" }),
      onStop: () => dispatch({ type: "press-stop" }),
      onDismissAlert: () => dispatch({ type: "dismiss-alert" }),
      onDismissFramesLost: () =>
        dispatch({ type: "dismiss-frames-lost-alert" }),
      onRetryCamera: () => dispatch({ type: "press-retry" }),
      onSetSceneOverride: (clipId, sceneOverride) =>
        editor.current.clipDispatch({
          type: "set-scene-override",
          clipId,
          sceneOverride,
        }),
      onSubmitMicSettings: (clipId, settings) =>
        editor.current.clipDispatch({
          type: "mic-settings-submitted",
          clipId,
          ...settings,
        }),
      micOffsetRefusal,
      onDismissMicOffsetRefusal: () =>
        editor.current.clipDispatch({ type: "mic-offset-refusal-dismissed" }),
    }),
    [store, dispatch, saver, micOffsetRefusal]
  );
  const capture = useMemo(
    (): RecorderCapture => ({
      isRecording,
      speech: toFrontendSpeechDetectorState(speech),
    }),
    [isRecording, speech]
  );
  return { controls, capture };
};
