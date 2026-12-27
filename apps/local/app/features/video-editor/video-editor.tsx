import { sameElements, useSelector } from "@/hooks/effect-store";
import type { ClipStore } from "./use-clip-state-selector";
import type { FootageNotFound } from "@/services/clip-source-files.server";
import { EditorVideoMenuProvider } from "./editor-video-menu";
import { EditorModals } from "./components/editor-modals";
import { ErrorOverlay } from "./components/error-overlay";
import { toast } from "@/components/ui/toast";
import { type ReferenceCandidate } from "./components/reference-panel";
import { EditorSidePanel } from "./components/editor-side-panel";
import { useSuggestions } from "./hooks/use-suggestions";
import { useFilmingAgent } from "./hooks/use-filming-agent";
import { useVideoEditor } from "./hooks/use-video-editor";
import {
  resolveSidePanelTab,
  DEFAULT_SIDE_PANEL_TAB,
  SIDE_PANEL_TAB_STORAGE_KEY,
  SIDE_PANEL_TABS,
} from "./side-panel-tab";
import type { AnimaticLine } from "@/features/animatic/animatic-lines";
import { useAutofillChaptersModal } from "./hooks/use-autofill-chapters-modal";
import { useChapterModal } from "./hooks/use-chapter-modal";
import { getHasLivePreview } from "./live-preview";
import { useKeyboardShortcuts } from "./hooks/use-keyboard-shortcuts";
import { useTeleprompterEditorMode } from "./hooks/use-teleprompter-editor-mode";
import { useTeleprompterView } from "@/features/teleprompter/teleprompter-view";
import { toCaptureStatus } from "./recorder-capture";
import { useTeleprompterConnected } from "./hooks/use-teleprompter-connected";
import { useWebSocket } from "./hooks/use-websocket";
import { useClipboardOperations } from "./hooks/use-clipboard-operations";
import { useCallback, type ReactNode, useEffect, useMemo } from "react";
import { enableVideoEditorMode } from "@/lib/diagram-window";
import { useHoldJobToastsWhileRecording } from "@/features/jobs/job-toasts";
import { useDiagramRecordingStatus } from "./use-diagram-recording-status";
import {
  useLocalStorage,
  useLocalStorageOneOf,
} from "@/hooks/use-local-storage";
import type { DatabaseId, FrontendId, SessionId } from "./clip-state-reducer";
import { isClip } from "./clip-utils";
import { getTotalDuration } from "./run-times";
import { type FrontendSpeechDetectorState } from "./speech-detector-reducer";
import type { SilenceLength } from "@/silence-detection-constants";
import {
  VideoEditorContext,
  type UpdateClipDiagramPinFn,
  type VideoEditorContextType,
} from "./video-editor-context";
import { useEditorModalsReducer } from "./hooks/use-editor-modals-reducer";
import type { VideoFormat } from "@/features/videos/video-format";
import type { ClipOverlay } from "./overlay-preview";
import { useOverlaysByClipId } from "./overlay-spill";
import {
  getClipsToAggressivelyPreload,
  getShowVideoPlayer,
  getShowLiveStream,
  getShowLastFrame,
  getDatabaseClipBeforeInsertionPoint,
  getTimelineItems,
  getSessionPanels,
  getCurrentClip,
  getAllClipsHaveSilenceDetected,
  getAllClipsHaveText,
  getClipComputedProps,
  getAreAnyClipsDangerous,
} from "./video-editor-selectors";

/** The parts of the editor a layout places. */
export type VideoEditorLayoutParts = {
  /** The Setup Instructions, Reference and Suggestions tabs. */
  sidePanel: ReactNode;
};

export type VideoEditorLayout = (parts: VideoEditorLayoutParts) => ReactNode;

export type VideoEditorProps = {
  videoFormat: VideoFormat;
  /**
   * The clip reducer's store: the Clips, Chapters, Recording Sessions, the
   * insertion point and the error. The editor and its components each read
   * their own slice of it.
   */
  clipStore: ClipStore;
  filming: boolean;
  onFilmingChange: VideoEditorContextType["onFilmingChange"];
  cvmRecorder: VideoEditorContextType["cvmRecorder"];
  calibrationGate: VideoEditorContextType["calibrationGate"];
  videoTitle: string;
  videoRev: number;
  lessonPath?: string;
  repoName?: string;
  repoId?: string;
  lessonId?: string;
  /**
   * Lays the editor out. The edit route's is `EditorLayout`; another route may
   * supply its own, drawn from `VideoEditorContext`'s components.
   */
  layout: VideoEditorLayout;
  /**
   * Whether the layout plays Clips back. Without replay (the Streaming tab),
   * no editor key or teleprompter mark plays a Clip or edits the timeline.
   */
  replay: boolean;
  videoId: string;
  speechDetectorState: FrontendSpeechDetectorState;
  silenceLength: SilenceLength;
  onSilenceLengthChange: (silenceLength: SilenceLength) => void;
  isRecordingActive: boolean;
  onClipsRemoved: (clipIds: FrontendId[]) => void;
  onClipsRetranscribe: (clipIds: FrontendId[]) => void;
  fsData: Promise<{
    hasExplainerFolder: boolean;
    standaloneFiles: Array<{ path: string }>;
    files: Array<{ path: string; size: number; defaultEnabled: boolean }>;
  }>;
  /** Transcripts of the previous Video's Clips, for the Suggestions tab. */
  previousVideoClips: string[];
  filmingAgent?: boolean;
  videoCount: number;
  animatic: AnimaticLine[];
  /** Every Overlay on this Video — the loader's own read, no in-UI authoring. */
  overlays: ClipOverlay[];
  /**
   * Clips whose Footage is on no reachable Storage Root, by Clip database
   * id, with the message shown in place of the player.
   */
  footageNotFound: Record<string, FootageNotFound>;
  /**
   * The gain (dB) the preview adds to each Clip, by Clip database id, from
   * its file's measured loudness (`preview-gain.ts`). A Clip missing from it
   * (one added since the page loaded) gets `clipPreviewGainDb`'s fallback.
   */
  previewGainDb: Record<string, number>;
  /** Does this video have an Old Script? Enables "Copy old script". */
  hasScript: boolean;
  referenceCandidates: ReferenceCandidate[];
  onAddReferenceChapterAt: (input: {
    videoId: string;
    targetItemId: string;
    targetItemType: "clip" | "chapter";
    position: "before" | "after";
    name: string;
  }) => void;
  onEditReferenceChapterName: (
    chapterId: string,
    name: string,
    rev: number
  ) => void;
  onDeleteReferenceChapter: (chapterId: string) => void;
  onAutofillChapters: (
    videoId: string,
    sections: Array<{ beforeClipId: string; title: string }>
  ) => Promise<void>;
  onSetInsertionPoint: (mode: "after" | "before", clipId: FrontendId) => void;
  onDeleteLatestInsertedClip: () => void;
  onTogglePause: () => void;
  onTogglePauseForClip: (clipId: FrontendId) => void;
  onToggleZoomForClip: (clipId: FrontendId) => void;
  onEditClipText: VideoEditorContextType["onEditClipText"];
  onMoveClip: (clipId: FrontendId, direction: "up" | "down") => void;
  onAddChapter: (name: string) => void;
  onUpdateChapter: (chapterId: FrontendId, name: string) => void;
  onAddChapterAt: VideoEditorContextType["onAddChapterAt"];
  onAddEffectClipAt: VideoEditorContextType["onAddEffectClipAt"];
  onRestoreClip: (clipId: FrontendId) => void;
  onPermanentlyRemoveArchived: (scope: SessionId | "all") => void;
  onCreateVideoFromSelection: (
    clipIds: FrontendId[],
    chapterIds: FrontendId[],
    title: string,
    mode: "copy" | "move"
  ) => void;
  onUpdateClipDiagramPin: UpdateClipDiagramPinFn;
  onRemoveWebLink: (clipId: FrontendId, linkId: DatabaseId) => void;
};

/**
 * The video editor's context, its Stream Deck, keyboard, teleprompter and
 * Suggestions wiring, and its dialogs, around a layout the caller supplies.
 */
export const VideoEditor = (props: VideoEditorProps) => {
  const items = useSelector(props.clipStore, (s) => s.items, sameElements);
  const sessions = useSelector(
    props.clipStore,
    (s) => s.sessions,
    sameElements
  );
  const insertionPoint = useSelector(props.clipStore, (s) => s.insertionPoint);
  const error = useSelector(props.clipStore, (s) => s.error);
  const refusal = useSelector(props.clipStore, (s) => s.refusal);

  useEffect(() => {
    if (refusal) toast.error(refusal.message);
  }, [refusal]);

  // Filter items for the main timeline (excludes optimistic clips and archived items)
  const timelineItems = useMemo(() => getTimelineItems(items), [items]);

  // Derive clips from timeline items for playback, timecodes, etc. This is also
  // exactly what a Copy Video duplicates — clips on the database that aren't on
  // their way to the archive — so its length is what the Copy Video modal shows.
  const clips = useMemo(() => timelineItems.filter(isClip), [timelineItems]);
  const overlaysByClipId = useOverlaysByClipId(clips, props.overlays);

  // Derive session panel data for RecordingSessionPanel components
  const sessionPanels = useMemo(
    () => getSessionPanels(items, sessions),
    [items, sessions]
  );

  useEffect(() => enableVideoEditorMode(), []);
  useDiagramRecordingStatus(props.isRecordingActive, props.videoFormat);
  useHoldJobToastsWhileRecording(props.isRecordingActive);

  const { state, dispatch } = useVideoEditor({
    items: timelineItems,
    allItems: items,
    clips: clips,
    insertionPoint: insertionPoint,
    onClipsRemoved: props.onClipsRemoved,
    onClipsRetranscribe: props.onClipsRetranscribe,
    onTogglePauseForClip: props.onTogglePauseForClip,
    onToggleZoomForClip: props.onToggleZoomForClip,
    onMoveClip: props.onMoveClip,
    onCreateVideoFromSelection: props.onCreateVideoFromSelection,
    replay: props.replay,
  });

  const clipsToAggressivelyPreload = getClipsToAggressivelyPreload(
    state.currentClipId,
    timelineItems,
    state.selectedClipsSet
  );

  const currentClipId = state.currentClipId;

  const {
    state: modalsState,
    dispatch: modalDispatch,
    onModalOpenChange,
  } = useEditorModalsReducer();

  const {
    openForMain: onOpenAutofillChaptersModal,
    openForReference: onOpenAutofillForReference,
    modal: autofillChaptersModal,
  } = useAutofillChaptersModal({
    mainVideoId: props.videoId,
    mainVideoTitle: props.videoTitle,
    clips,
    referenceCandidates: props.referenceCandidates,
    onAutofillChapters: props.onAutofillChapters,
  });

  const {
    chapterNamingModal,
    setChapterNamingModal,
    generateDefaultChapterName,
    onEditChapter,
    onAddChapterBefore,
    onAddChapterAfter,
    onAddIntroChapter,
    onOpenCreateChapterModal,
  } = useChapterModal(
    timelineItems,
    state.selectedClipsSet,
    props.onAddChapter
  );

  const onRemoveWebLink = props.onRemoveWebLink;

  useKeyboardShortcuts(dispatch);

  // Setup WebSocket connection for Stream Deck integration
  useWebSocket({
    dispatch,
    onDeleteLatestInsertedClip: props.onDeleteLatestInsertedClip,
    onTogglePause: props.onTogglePause,
    onPermanentlyRemoveArchived: props.onPermanentlyRemoveArchived,
    setChapterNamingModal,
    generateDefaultChapterName,
    enabled: props.filming,
  });

  // Clipboard operations for transcript and YouTube chapters
  const {
    copyTranscriptToClipboard,
    copyYoutubeChaptersToClipboard,
    isCopied,
    isChaptersCopied,
    youtubeChapters,
  } = useClipboardOperations(timelineItems);

  const totalDuration = getTotalDuration(timelineItems);

  const hasLivePreview = useSelector(
    props.cvmRecorder.store,
    getHasLivePreview
  );
  const showVideoPlayer = getShowVideoPlayer(
    state.runningState,
    hasLivePreview
  );
  const showLiveStream = getShowLiveStream(hasLivePreview, state.runningState);
  const showLastFrame = getShowLastFrame(state.showLastFrameOfVideo);

  const databaseClipToShowLastFrameOf = getDatabaseClipBeforeInsertionPoint(
    timelineItems,
    insertionPoint
  );

  const currentClip = getCurrentClip(clips, currentClipId);

  const allClipsHaveSilenceDetected = getAllClipsHaveSilenceDetected(clips);

  const allClipsHaveText = getAllClipsHaveText(clips);

  const clipComputedProps = useMemo(
    () => getClipComputedProps(timelineItems),
    [timelineItems]
  );

  const areAnyClipsDangerous = getAreAnyClipsDangerous(clips);

  const handleCreateVideoFromSelection = useCallback(
    (title: string, mode: "copy" | "move") => {
      dispatch({
        type: "create-video-from-selection-confirmed",
        title,
        mode,
      });
    },
    [dispatch]
  );

  const [storedReferenceVideoId, setStoredReferenceVideoId] = useLocalStorage(
    `video-editor:reference:${props.videoId}`
  );
  const referenceVideoId = storedReferenceVideoId || null;

  // One choice for every Video: the next Video opens on the same tab.
  const [persistedTab, setPersistedTab] = useLocalStorageOneOf(
    SIDE_PANEL_TAB_STORAGE_KEY,
    SIDE_PANEL_TABS,
    DEFAULT_SIDE_PANEL_TAB
  );

  const activeReference =
    referenceVideoId &&
    props.referenceCandidates.some((c) => c.id === referenceVideoId)
      ? referenceVideoId
      : null;

  const hasReference = activeReference !== null;
  const activeTab = resolveSidePanelTab({ persistedTab, hasReference });

  const isTeleprompterConnected = useTeleprompterConnected(props.filming);
  const teleprompterView = useTeleprompterView();

  // Above the error-overlay early return, because these are hooks.
  const filmingAgentOn = props.filmingAgent ?? false;
  const suggestions = useSuggestions({
    videoId: props.videoId,
    tabShowing: !filmingAgentOn && activeTab === "suggestions",
    teleprompterConnected: !filmingAgentOn && isTeleprompterConnected,
    teleprompterView,
    animatic: props.animatic,
    items: timelineItems,
    allItems: items,
    insertionPoint: insertionPoint,
    fsData: props.fsData,
    previousVideoClips: props.previousVideoClips,
  });

  const filmingAgent = useFilmingAgent({
    videoId: props.videoId,
    videoTitle: props.videoTitle,
    tabShowing: filmingAgentOn && activeTab === "suggestions",
    teleprompterConnected: filmingAgentOn && isTeleprompterConnected,
    teleprompterView,
    animatic: props.animatic,
    items: timelineItems,
    allItems: items,
    insertionPoint: insertionPoint,
    fsData: props.fsData,
    previousVideoClips: props.previousVideoClips,
  });

  useTeleprompterEditorMode({
    videoId: props.videoId,
    capture: toCaptureStatus({
      isRecording: props.isRecordingActive,
      speech: props.speechDetectorState,
    }),
    items: items,
    sessions: sessions,
    insertionPoint: insertionPoint,
    playingClipId:
      state.runningState === "playing" ? (state.currentClipId ?? null) : null,
    suggestion: filmingAgentOn
      ? filmingAgent.teleprompterSuggestion
      : suggestions.teleprompterSuggestion,
    enabled: props.filming,
    onClipMarkClicked: (clipId) =>
      dispatch({
        type: "click-teleprompter-mark",
        clipId: clipId as FrontendId,
      }),
  });

  // Adding a reference auto-switches the persisted tab to Reference so the
  // newly-added reader surfaces; removing (next === null) leaves the tab alone.
  const handleSetReferenceVideoId = useCallback(
    (next: string | null) => {
      setStoredReferenceVideoId(next ?? "");
      if (next) setPersistedTab("reference");
    },
    [setStoredReferenceVideoId, setPersistedTab]
  );

  const contextValue = useMemo(
    () => ({
      // From videoStateReducer
      runningState: state.runningState,
      currentClipId: state.currentClipId,
      currentTimeInClip: state.currentTimeInClip,
      selectedClipsSet: state.selectedClipsSet,
      clipIdsPreloaded: state.clipIdsPreloaded,
      playbackRate: state.playbackRate,
      showLastFrameOfVideo: state.showLastFrameOfVideo,
      scrubSeekTime: state.scrubSeekTime,
      playheadRestarts: state.playheadRestarts,
      dispatch,

      // Computed
      clips,
      currentClip,
      currentClipProfile: currentClip?.profile ?? undefined,
      showVideoPlayer,
      showLiveStream,
      showLastFrame,
      clipComputedProps,
      totalDuration,
      clipsToAggressivelyPreload,
      allClipsHaveText,
      allClipsHaveSilenceDetected,
      areAnyClipsDangerous,
      databaseClipToShowLastFrameOf,

      // Route-level props
      videoFormat: props.videoFormat,
      clipMockupCount: props.animatic.filter((l) => l.type === "clip-mockup")
        .length,
      clipStore: props.clipStore,
      items: timelineItems,
      allItems: items,
      overlays: props.overlays,
      overlaysByClipId,
      footageNotFound: props.footageNotFound,
      previewGainDb: props.previewGainDb,
      sessions: sessions,
      sessionPanels,
      videoTitle: props.videoTitle,
      videoRev: props.videoRev,
      videoId: props.videoId,
      repoName: props.repoName,
      lessonPath: props.lessonPath,
      repoId: props.repoId,
      lessonId: props.lessonId,
      fsData: props.fsData,
      videoCount: props.videoCount,
      referenceCandidates: props.referenceCandidates,
      referenceVideoId,
      setReferenceVideoId: handleSetReferenceVideoId,
      insertionPoint: insertionPoint,
      cvmRecorder: props.cvmRecorder,
      calibrationGate: props.calibrationGate,
      speechDetectorState: props.speechDetectorState,
      silenceLength: props.silenceLength,
      setSilenceLength: props.onSilenceLengthChange,
      isRecordingActive: props.isRecordingActive,
      isTeleprompterConnected,
      filming: props.filming,
      onFilmingChange: props.onFilmingChange,

      // Callbacks
      onSetInsertionPoint: props.onSetInsertionPoint,
      onMoveClip: props.onMoveClip,
      onTogglePauseForClip: props.onTogglePauseForClip,
      onToggleZoomForClip: props.onToggleZoomForClip,
      onEditClipText: props.onEditClipText,
      onAddChapter: props.onAddChapter,
      onUpdateChapter: props.onUpdateChapter,
      onAddChapterAt: props.onAddChapterAt,
      onAddEffectClipAt: props.onAddEffectClipAt,
      onRestoreClip: props.onRestoreClip,
      onPermanentlyRemoveArchived: props.onPermanentlyRemoveArchived,
      onClipFinished: () => {
        dispatch({ type: "clip-finished" });
      },
      onUpdateCurrentTime: (time: number) => {
        dispatch({ type: "update-clip-current-time", time });
      },
      onAddIntroChapter,
      onOpenCreateChapterModal,
      onEditChapter,
      onAddChapterBefore,
      onAddChapterAfter,
      generateDefaultChapterName,

      // Clipboard
      copyTranscriptToClipboard,
      copyYoutubeChaptersToClipboard,
      youtubeChapters,
      isCopied,
      isChaptersCopied,

      // From editorModalsReducer
      openModal: modalsState.openModal,
      micSettingsClipId: modalsState.micSettingsClipId,
      editTranscriptClipId: modalsState.editTranscriptClipId,
      modalDispatch,
      onModalOpenChange,

      onOpenAutofillChaptersModal,

      onUpdateClipDiagramPin: props.onUpdateClipDiagramPin,

      // Web links
      onRemoveWebLink,
    }),
    [
      state,
      dispatch,
      clips,
      currentClip,
      showVideoPlayer,
      showLiveStream,
      showLastFrame,
      clipComputedProps,
      totalDuration,
      clipsToAggressivelyPreload,
      allClipsHaveText,
      allClipsHaveSilenceDetected,
      areAnyClipsDangerous,
      databaseClipToShowLastFrameOf,
      props.videoFormat,
      props.animatic,
      props.clipStore,
      items,
      timelineItems,
      sessions,
      sessionPanels,
      props.overlays,
      overlaysByClipId,
      props.footageNotFound,
      props.previewGainDb,
      props.videoTitle,
      props.videoId,
      props.repoName,
      props.lessonPath,
      props.repoId,
      props.lessonId,
      props.fsData,
      props.videoCount,
      props.referenceCandidates,
      referenceVideoId,
      handleSetReferenceVideoId,
      insertionPoint,
      props.cvmRecorder,
      props.calibrationGate,
      props.speechDetectorState,
      props.silenceLength,
      props.onSilenceLengthChange,
      props.isRecordingActive,
      isTeleprompterConnected,
      props.filming,
      props.onFilmingChange,
      props.onSetInsertionPoint,
      props.onMoveClip,
      props.onTogglePauseForClip,
      props.onToggleZoomForClip,
      props.onEditClipText,
      props.onAddChapter,
      props.onUpdateChapter,
      props.onAddChapterAt,
      props.onAddEffectClipAt,
      props.onRestoreClip,
      props.onPermanentlyRemoveArchived,
      copyTranscriptToClipboard,
      copyYoutubeChaptersToClipboard,
      youtubeChapters,
      isCopied,
      isChaptersCopied,
      modalsState,
      modalDispatch,
      onModalOpenChange,
      onAddIntroChapter,
      onOpenCreateChapterModal,
      onEditChapter,
      onAddChapterBefore,
      onAddChapterAfter,
      generateDefaultChapterName,
      onOpenAutofillChaptersModal,
      props.onUpdateClipDiagramPin,
      onRemoveWebLink,
    ]
  );

  // Show error overlay if there's a fatal error
  if (error) {
    return <ErrorOverlay error={error} />;
  }

  const modals = (
    <EditorModals
      chapterNamingModal={chapterNamingModal}
      onCloseChapterNamingModal={() => setChapterNamingModal(null)}
      clipCount={clips.length}
      hasScript={props.hasScript}
      onCreateVideoFromSelection={handleCreateVideoFromSelection}
      autofillChaptersModal={autofillChaptersModal}
    />
  );

  const sidePanel: ReactNode = (
    <EditorSidePanel
      activeTab={activeTab}
      hasReference={hasReference}
      onTabChange={setPersistedTab}
      videoId={props.videoId}
      suggestions={suggestions}
      filmingAgent={filmingAgentOn ? filmingAgent : null}
      referenceCandidates={props.referenceCandidates}
      referenceVideoId={activeReference}
      onRemoveReference={() => handleSetReferenceVideoId(null)}
      onAddReferenceChapterAt={props.onAddReferenceChapterAt}
      onEditReferenceChapterName={props.onEditReferenceChapterName}
      onDeleteReferenceChapter={props.onDeleteReferenceChapter}
      onAutofillReferenceChapters={() => {
        if (activeReference) onOpenAutofillForReference(activeReference);
      }}
    />
  );

  return (
    <VideoEditorContext.Provider value={contextValue}>
      <EditorVideoMenuProvider>
        {props.layout({ sidePanel })}
        {modals}
      </EditorVideoMenuProvider>
    </VideoEditorContext.Provider>
  );
};
