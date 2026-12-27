import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useNavigate, useRevalidator } from "react-router";
import type {
  ClipOnDatabase,
  ChapterOnDatabase,
  ClipMockupOnTimeline,
  DatabaseId,
  TimelineItem,
} from "./clip-state-reducer";
import { clipStateReducer, createFrontendId } from "./clip-state-reducer";
import { defaultInsertionPoint } from "./insert-at-point";
import type { PauseType } from "@/services/video-processing-service";
import { resolveClipZoomType } from "@/features/videos/clip-zoom";
import { useSilenceLength } from "./use-silence-length";
import { useCvmRecorder } from "./use-cvm-recorder";
import { useCalibrationGate } from "./use-calibration-gate";
import { captureProps } from "./recorder-capture";
import { createEditEffectHandlers } from "./edit-effect-handlers";
import type { TakeSaver } from "./take-saver";
import { saveClipDiagramPin } from "./save-clip-diagram-pin";
import {
  CLIP_MOCKUPS_POLL_MS,
  haveClipMockupsChanged,
} from "./clip-mockups-poll";
import { useClipTranscriptionJobs } from "./use-clip-transcription-jobs";
import type { ClipStore } from "./use-clip-state-selector";
import { useBrowserLinkCapture } from "./hooks/use-browser-link-capture";
import type { VideoEditorProps } from "./video-editor";
import { useUploadActions } from "@/features/upload-manager/upload-context";
import { useFocusRevalidate } from "@/hooks/use-focus-revalidate";
import { useEffectStore, useSelector } from "@/hooks/effect-store";
import { getActiveDiagramId } from "@/lib/diagram-window";
import { browserFocus, diagramFocus } from "@/lib/focus-tracker";
import {
  createHttpClipService,
  resolveInsertionPoint,
} from "@/services/clip-service";
import type { VideoEditorLoaderData } from "@/services/video-editor-loader.server";
import { log } from "@/packages/log";
import {
  clipMockupAudioUrl,
  clipMockupFrameUrl,
} from "@/features/clip-mockups/clip-mockup-frame-url";
import { nowMs } from "@/packages/clock";

const clipService = createHttpClipService();

/** Everything `VideoEditor` takes but its layout and whether it replays. */
export type VideoEditorWiring = Omit<VideoEditorProps, "layout" | "replay">;

/**
 * The video editor's wiring for one Video: the clip reducer and its effects,
 * the CVM recorder adapter (ADR 0044, mattpocock/personal-wiki#1023) with its Recording Session (ADR 0050, mattpocock/personal-wiki#1030),
 * the AV Calibration gate, speech detection and the Silence Length. Spread it
 * into `VideoEditor` and give it a layout. The edit route does; so may any
 * route that loads `loadVideoEditor`. Mount the caller with `key` set to the
 * Video's id: the reducers start from the first render's `loaderData`.
 *
 * `filming` is the Filming toggle (#2949): off, none of the filming
 * machinery mounts (the recorder event stream, browser-link capture, the
 * calibration clock, stop-recording-on-leave, and in `VideoEditor` the Stream
 * Deck socket and the teleprompter link). A route that offers the toggle
 * passes `onFilmingChange`; one that always films (the Streaming tab) passes
 * `filming: true` alone.
 *
 * The clip reducer lives in a store (`hooks/effect-store.ts`). The wiring
 * subscribes only to the mic offset refusal it hands the recorder, so a clip
 * event re-renders what shows its change, not the route. `VideoEditor` and
 * its components read their slices of `clipStore`.
 */
export const useVideoEditorWiring = (
  loaderData: VideoEditorLoaderData,
  filmingToggle: {
    filming: boolean;
    onFilmingChange?: (filming: boolean) => void;
  }
): VideoEditorWiring => {
  const { filming } = filmingToggle;
  const navigate = useNavigate();
  const revalidator = useRevalidator();

  const { startClipTranscription } = useUploadActions();
  // What the effect handlers need that is made after them: the clip store
  // (they read the clip state as it is when they run) and the CVM
  // recorder's saver. Set on layout below, before the store's effects start
  // on mount.
  const latest = useRef<{ clipStore: ClipStore; saveTakes: TakeSaver } | null>(
    null
  );
  const effectHandlers = useMemo(
    () =>
      createEditEffectHandlers({
        videoId: loaderData.video.id,
        clipService,
        getClipState: () => latest.current!.clipStore.getSnapshot(),
        // Fire and forget: the loader's fresh data arrives as a new render.
        revalidate: () => void revalidator.revalidate(),
        whiteNoiseAssetPath: loaderData.whiteNoiseAssetPath,
        saveTakes: (session, takes) =>
          latest.current!.saveTakes(session, takes),
        startClipTranscription,
      }),
    [loaderData.video.id, startClipTranscription]
  );

  const clipStore: ClipStore = useEffectStore(
    clipStateReducer,
    () => initialClipState(loaderData),
    effectHandlers
  );
  const { dispatch } = clipStore;
  const micOffsetRefusal = useSelector(
    clipStore,
    (state) => state.micOffsetRefusal
  );

  useClipTranscriptionJobs(loaderData.video.id, dispatch);

  useEffect(() => {
    dispatch({ type: "clip-mockups-read", items: loadedItems(loaderData) });
  }, [loaderData, dispatch]);

  const [silenceLength, setSilenceLength] = useSilenceLength();

  // Feeds the Chrome extension's link-capture events into the clip reducer,
  // which keeps the pages shown while a clip records. Best-effort.
  useBrowserLinkCapture(filming, (event) => {
    dispatch({ type: "browser-event", event });
    if (event.type === "browser-focus") {
      if (event.focused) browserFocus.focus();
      else browserFocus.blur();
    }
  });

  // The CVM recorder's takes (it adapts onto the clip reducer: ADR 0044 (mattpocock/personal-wiki#1023)).
  const onNewClipOptimisticallyAdded = (take: {
    scene: string | null;
    profile: string | null;
    soundDetectionId: string;
  }) => dispatch({ type: "new-optimistic-clip-detected", ...take });
  const onClipAudioWindowClosed = () => {
    const activeSession = clipStore
      .getSnapshot()
      .sessions.find((s) => s.status === "recording");
    if (!activeSession) return;
    dispatch({
      type: "clip-audio-window-closed",
      sessionId: activeSession.id,
      activeDiagramId: getActiveDiagramId(),
      diagramFocused: diagramFocus.isFocused(),
      ts: nowMs(),
    });
  };

  const { controls: cvmRecorder, capture: recorderCapture } = useCvmRecorder({
    video: loaderData.video,
    filming,
    silenceLength,
    clipDispatch: dispatch,
    onNewClipOptimisticallyAdded,
    onClipAudioWindowClosed,
    micOffsetRefusal,
    insertionPoint: () => {
      const { insertionPoint, items } = clipStore.getSnapshot();
      return resolveInsertionPoint(insertionPoint, items);
    },
  });
  const saveTakes = cvmRecorder.saveTakes;
  useLayoutEffect(() => {
    latest.current = { clipStore, saveTakes };
  }, [clipStore, saveTakes]);

  const calibrationGate = useCalibrationGate({
    lastPassed: loaderData.lastPassedCalibration,
    checkedAtMs: loaderData.checkedAtMs,
    enabled: filming,
  });

  const capture = captureProps(recorderCapture);

  useFocusRevalidate({
    enabled: !capture.isRecordingActive,
    intervalMs: CLIP_MOCKUPS_POLL_MS,
    isStale: () =>
      haveClipMockupsChanged(
        loaderData.video.id,
        loaderData.clipMockupsSignature
      ),
  });

  return {
    videoFormat: loaderData.video.format as "landscape" | "short",
    clipStore,
    filming,
    onFilmingChange: filmingToggle.onFilmingChange ?? null,
    onClipsRemoved: (clipIds) => {
      dispatch({ type: "clips-deleted", clipIds: clipIds });
    },
    onClipsRetranscribe: (clipIds) => {
      dispatch({
        type: "clips-retranscribing",
        clipIds,
        jobId: crypto.randomUUID(),
      });
    },
    onSetInsertionPoint: (mode, clipId) => {
      if (mode === "after") {
        dispatch({ type: "set-insertion-point-after", clipId });
      } else {
        dispatch({ type: "set-insertion-point-before", clipId });
      }
    },
    onDeleteLatestInsertedClip: () => {
      dispatch({ type: "delete-latest-inserted-clip" });
    },
    onTogglePause: () => {
      dispatch({ type: "toggle-pause-at-insertion-point" });
    },
    onTogglePauseForClip: (clipId) => {
      dispatch({ type: "toggle-pause-for-clip", clipId });
    },
    onToggleZoomForClip: (clipId) => {
      dispatch({ type: "toggle-zoom-for-clip", clipId });
    },
    onEditClipText: (clipId, text) => {
      dispatch({ type: "clip-text-edited", clipId, text });
    },
    onMoveClip: (clipId, direction) => {
      dispatch({ type: "move-clip", clipId, direction });
    },
    onAddChapter: (name) => {
      dispatch({ type: "add-chapter", name });
    },
    onUpdateChapter: (chapterId, name) => {
      dispatch({ type: "update-chapter", chapterId, name });
    },
    onAddChapterAt: (name, position, itemId) => {
      dispatch({ type: "add-chapter-at", name, position, itemId });
    },
    onAddEffectClipAt: (effectType, position, itemId) => {
      dispatch({ type: "add-effect-clip-at", effectType, position, itemId });
    },
    onRestoreClip: (clipId) => {
      dispatch({ type: "restore-clip", clipId });
    },
    onPermanentlyRemoveArchived: (scope) => {
      dispatch(
        scope === "all"
          ? { type: "permanently-remove-all-archived" }
          : { type: "permanently-remove-archived", sessionId: scope }
      );
    },
    cvmRecorder: cvmRecorder,
    calibrationGate: calibrationGate,
    repoId: loaderData.video.lesson?.section.commit.repo.id,
    lessonId: loaderData.video.lesson?.id,
    videoTitle: loaderData.video.title,
    videoRev: loaderData.video.rev,
    lessonPath: loaderData.video.lesson?.title,
    repoName: loaderData.video.lesson?.section.commit.repo.name,
    videoId: loaderData.video.id,
    ...capture,
    silenceLength: silenceLength,
    onSilenceLengthChange: setSilenceLength,
    fsData: loaderData.fsData,
    previousVideoClips: loaderData.previousVideoClips,
    filmingAgent: loaderData.filmingAgent,
    videoCount: loaderData.videoCount,
    referenceCandidates: loaderData.referenceCandidates,
    animatic: loaderData.animatic,
    overlays: loaderData.overlays,
    footageNotFound: loaderData.footageNotFound,
    previewGainDb: loaderData.previewGainDb,
    hasScript: loaderData.hasScript,
    onAddReferenceChapterAt: ({
      videoId,
      targetItemId,
      targetItemType,
      position,
      name,
    }) => {
      clipService
        .createChapterAtPosition({
          videoId,
          name,
          position,
          targetItemId,
          targetItemType,
        })
        .then(() => revalidator.revalidate())
        .catch((error) => {
          log.error("Failed to add reference chapter", error);
        });
    },
    onEditReferenceChapterName: (chapterId, name, rev) => {
      clipService
        .updateChapter(chapterId, name, rev)
        .then(() => revalidator.revalidate())
        .catch((error) => {
          log.error("Failed to edit reference chapter", error);
          dispatch({
            type: "effect-failed",
            effectType: "update-chapter",
            message:
              error instanceof Error
                ? error.message
                : "Failed to update chapter",
          });
        });
    },
    onDeleteReferenceChapter: (chapterId) => {
      clipService
        .archiveChapters([chapterId])
        .then(() => revalidator.revalidate())
        .catch((error) => {
          log.error("Failed to delete reference chapter", error);
        });
    },
    onAutofillChapters: async (videoId, sections) => {
      try {
        const inserted = await clipService.autofillChapters({
          videoId,
          sections,
        });
        if (videoId === loaderData.video.id) {
          dispatch({
            type: "chapters-replaced",
            sections: inserted.map((s) => ({
              databaseId: s.id as DatabaseId,
              name: s.name,
              beforeClipDatabaseId: s.beforeClipId as DatabaseId,
            })),
          });
        }
        // Not awaited: the chapters are already in the clip reducer.
        void revalidator.revalidate();
      } catch (error) {
        log.error("Failed to autofill chapters", error);
        throw error;
      }
    },
    onUpdateClipDiagramPin: (
      clipFrontendId,
      clipDatabaseId,
      diagramSnapshotId,
      diagramName
    ) => {
      saveClipDiagramPin(clipDatabaseId, diagramSnapshotId)
        .then(() =>
          dispatch({
            type: "update-clip-diagram-pin",
            clipId: clipFrontendId,
            diagramSnapshotId,
            diagramName,
          })
        )
        .catch((error) => {
          log.error("Failed to update diagram pin", error);
        });
    },
    onRemoveWebLink: (clipId, linkId) => {
      dispatch({ type: "remove-clip-web-link", clipId, linkId });
    },
    onCreateVideoFromSelection: (
      frontendClipIds,
      frontendChapterIds,
      title,
      mode
    ) => {
      // Map frontend IDs to database IDs (cast to string for ClipService),
      // from the Clips as they are at the press.
      const { items } = clipStore.getSnapshot();
      const clipIds: string[] = [];
      for (const frontendId of frontendClipIds) {
        const clip = items.find((c) => c.frontendId === frontendId);
        if (clip?.type === "on-database") {
          clipIds.push(clip.databaseId as string);
        }
      }

      const chapterIds: string[] = [];
      for (const frontendId of frontendChapterIds) {
        const section = items.find((c) => c.frontendId === frontendId);
        if (section?.type === "chapter-on-database") {
          chapterIds.push(section.databaseId as string);
        }
      }

      clipService
        .createVideoFromSelection({
          sourceVideoId: loaderData.video.id,
          clipIds,
          chapterIds,
          title,
          mode,
        })
        .then((newVideo) => {
          // Leaving the page: nothing here waits on the navigation.
          void navigate(`/videos/${newVideo.id}/edit`);
        })
        .catch((error) => {
          dispatch({
            type: "effect-failed",
            effectType: "create-video-from-selection",
            message:
              error instanceof Error
                ? error.message
                : "Failed to create video from selection",
          });
        });
    },
  };
};

const loadedItems = (loaderData: VideoEditorLoaderData): TimelineItem[] =>
  loaderData.items.map((item): TimelineItem => {
    if (item.type === "clip") {
      const clip = item.data;
      return {
        ...clip,
        type: "on-database",
        frontendId: createFrontendId(),
        databaseId: clip.id as DatabaseId,
        insertionOrder: null,
        pauseType: clip.pauseType as PauseType,
        zoomType: resolveClipZoomType(clip.zoomType),
        diagramSnapshotId: clip.diagramSnapshotId ?? null,
        diagramName: clip.diagramSnapshot?.diagram?.name ?? null,
        webLinks: (clip.webLinks ?? []) as ClipOnDatabase["webLinks"],
      } satisfies ClipOnDatabase;
    } else if (item.type === "clipMockup") {
      const clipMockup = item.data;
      const files = loaderData.clipMockupFiles[clipMockup.id];
      return {
        type: "clip-mockup",
        frontendId: createFrontendId(),
        clipMockupId: clipMockup.id,
        line: clipMockup.line,
        imageUrl: clipMockupFrameUrl(clipMockup.id, clipMockup.imagePath),
        voiceStatus: clipMockup.voiceStatus,
        voiceError: clipMockup.voiceError,
        durationSeconds: clipMockup.durationSeconds,
        audioUrl:
          files && !files.audioMissing && clipMockup.audioPath !== null
            ? clipMockupAudioUrl(clipMockup.id, clipMockup.audioPath)
            : null,
        speechStartSeconds: files?.speechStartSeconds ?? 0,
        imageMissing: files?.imageMissing ?? false,
      } satisfies ClipMockupOnTimeline;
    } else {
      const chapter = item.data;
      return {
        type: "chapter-on-database",
        frontendId: createFrontendId(),
        databaseId: chapter.id,
        name: chapter.name,
        rev: chapter.rev,
        insertionOrder: null,
      } satisfies ChapterOnDatabase;
    }
  });

/** The clip reducer's state as the editor opens, from the loader's. */
const initialClipState = (
  loaderData: VideoEditorLoaderData
): clipStateReducer.State => {
  const initialItems = loadedItems(loaderData);

  return {
    items: initialItems,
    clipIdsWithTranscriptWords: new Set(
      loaderData.clipIdsWithTranscriptWords as DatabaseId[]
    ),
    insertionOrder: 0,
    insertionPoint: defaultInsertionPoint(initialItems),
    error: null,
    sessions: [],
    clipTranscriptionJobs: {},
    micOffsetRefusal: null,
    jobEventCursor: loaderData.jobEventCursor,
  };
};
