import { useEffect, useMemo } from "react";
import { useEffectReducer } from "@/hooks/use-effect-reducer";
import {
  parseStringSet,
  readStored,
  writeStored,
} from "@/hooks/use-local-storage";
import type { AnimaticLine } from "@/features/animatic/animatic-lines";
import {
  formatAnimaticContext,
  formatClipMockupLine,
} from "@/features/article-writer/format-animatic-context";
import { isImageFilePath } from "@/lib/image-file-path";
import { subscribeActiveDiagramText } from "@/lib/diagram-window";
import type { TeleprompterView } from "@/features/teleprompter/teleprompter-view";
import { readSuggestionLines } from "@/prompts/generate-suggest-next-clip";
import type { FsData } from "../components/deferred-fs-panels";
import type {
  FrontendInsertionPoint,
  TimelineItem,
} from "../clip-state-reducer";
import {
  ALL_SOURCES_INCLUDED,
  createInitialSuggestionsState,
  getTeleprompterSuggestion,
  suggestionsOpenedBy,
  suggestionsReducer,
  suggestionsStateReducer,
} from "../suggestions-reducer";
import {
  getClipMockupAfterInsertionPoint,
  getClipTranscriptsBeforeInsertionPoint,
  getDatabaseClipBeforeInsertionPoint,
  getSteerAnchors,
  getTranscribedClipIds,
} from "../video-editor-selectors";
import { after } from "@/packages/clock";

/** One choice for every Video, not one per Video. */
const INCLUDED_SOURCES_KEY = "video-editor:suggestions-sources";

/** The repo files picked in the Context modal are this Video's own, too. */
const pickedFilesKey = (videoId: string) =>
  `video-editor:suggestions-files:${videoId}`;

/** How long drawing on the on-screen Diagram must pause before a new suggestion. */
const EDIT_PAUSE_MS = 1000;

export const readIncludedSources = (): suggestionsReducer.Included => {
  try {
    const raw = readStored(INCLUDED_SOURCES_KEY);
    if (!raw) return ALL_SOURCES_INCLUDED;
    const parsed = JSON.parse(raw) as Partial<suggestionsReducer.Included>;
    return {
      animatic: parsed.animatic !== false,
      diagram: parsed.diagram !== false,
      previousVideo: parsed.previousVideo !== false,
    };
  } catch {
    return ALL_SOURCES_INCLUDED;
  }
};

export const writeIncludedSources = (included: suggestionsReducer.Included) =>
  writeStored(INCLUDED_SOURCES_KEY, JSON.stringify(included));

/** The repo files picked for this Video, as last stored. */
export const readPickedFiles = (videoId: string): string[] => {
  const raw = readStored(pickedFilesKey(videoId));
  return raw ? [...parseStringSet(raw)] : [];
};

export const writePickedFiles = (videoId: string, paths: string[]) =>
  writeStored(pickedFilesKey(videoId), JSON.stringify(paths));

/**
 * The Suggestions tab's effect runner and its bridges to the editor. Every
 * decision is in `suggestions-reducer.ts`; this only does the I/O and reports
 * what the editor's state is.
 */
export function useSuggestions(input: {
  videoId: string;
  tabShowing: boolean;
  teleprompterConnected: boolean;
  teleprompterView: TeleprompterView;
  animatic: AnimaticLine[];
  /** The timeline's items, archived ones left out. */
  items: TimelineItem[];
  allItems: TimelineItem[];
  insertionPoint: FrontendInsertionPoint;
  /** The editor's file scan, which lists the Video's repo files. */
  fsData: FsData;
  /** Transcripts of the previous Video's Clips, oldest first. */
  previousVideoClips: string[];
}) {
  const openedBy = suggestionsOpenedBy(input);
  const [state, dispatch] = useEffectReducer<
    suggestionsReducer.State,
    suggestionsReducer.Action,
    suggestionsReducer.Effect
  >(
    suggestionsStateReducer,
    () =>
      createInitialSuggestionsState({
        videoId: input.videoId,
        included: readIncludedSources(),
        pickedFiles: readPickedFiles(input.videoId),
        previousVideoClips: input.previousVideoClips,
        openedOnTab: openedBy !== null,
        teleprompterShowsSuggestion: input.teleprompterView === "suggestion",
      }),
    {
      "stream-suggestion": (_state, effect, dispatch) => {
        const controller = new AbortController();
        const { requestId } = effect;
        (async () => {
          const res = await fetch(
            `/videos/${effect.videoId}/suggest-next-clip`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(effect.input),
              signal: controller.signal,
            }
          );
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let received = "";
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            received += decoder.decode(value, { stream: true });
            const text = readSuggestionLines(received);
            if (text !== null) {
              dispatch({ type: "suggestion-chunk-received", requestId, text });
            }
          }
          dispatch({ type: "suggestion-finished", requestId });
        })().catch(() => {
          if (!controller.signal.aborted) {
            dispatch({ type: "suggestion-failed", requestId });
          }
        });
        return () => controller.abort();
      },
      "store-included-sources": (_state, effect) => {
        writeIncludedSources(effect.included);
      },
      "store-picked-files": (_state, effect) => {
        writePickedFiles(effect.videoId, effect.paths);
      },
      "wait-for-edit-pause": (_state, effect, dispatch) => {
        const cancelTimer = after(EDIT_PAUSE_MS, () =>
          dispatch({ type: "edit-pause-elapsed", editId: effect.editId })
        );
        return cancelTimer;
      },
    }
  );

  // Bridge: Suggestions opening and closing.
  useEffect(() => {
    dispatch(
      openedBy === null
        ? { type: "suggestions-closed" }
        : { type: "suggestions-opened", by: openedBy }
    );
  }, [openedBy, dispatch]);

  // Bridge: the Diagram Playground reporting the on-screen Diagram's text.
  useEffect(
    () =>
      subscribeActiveDiagramText((text) =>
        dispatch({ type: "diagram-text-changed", text })
      ),
    [dispatch]
  );

  // Bridge: the file scan resolving lists the repo files the Context modal
  // offers. Images are left out: the suggestion is text only.
  const { videoId } = input;
  useEffect(() => {
    let live = true;
    input.fsData
      .then((fsData) => {
        if (!live) return;
        dispatch({
          type: "repo-files-listed",
          videoId,
          files: fsData.files
            .filter((file) => !isImageFilePath(file.path))
            .map((file) => ({ path: file.path, size: file.size })),
        });
      })
      // The scan failing leaves the modal empty; the editor reports it.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [input.fsData, videoId, dispatch]);

  // Bridge: what the editor holds that a suggestion is made from. Keyed on
  // content, so a re-render with the same Clips sends nothing.
  const animatic = useMemo(
    () => formatAnimaticContext(input.animatic),
    [input.animatic]
  );
  const targetId = getClipMockupAfterInsertionPoint(
    input.allItems,
    input.insertionPoint
  )?.clipMockupId;
  const targetClipMockup = useMemo(() => {
    const target = input.animatic.find(
      (line) => line.type === "clip-mockup" && line.id === targetId
    );
    return target?.type === "clip-mockup" ? formatClipMockupLine(target) : null;
  }, [input.animatic, targetId]);
  const clips = useMemo(
    () =>
      getClipTranscriptsBeforeInsertionPoint(input.items, input.insertionPoint),
    [input.items, input.insertionPoint]
  );
  const transcribedClipIds = useMemo(
    () => getTranscribedClipIds(input.items),
    [input.items]
  );
  const diagramSnapshotId =
    getDatabaseClipBeforeInsertionPoint(input.items, input.insertionPoint)
      ?.diagramSnapshotId ?? null;
  const clipsKey = JSON.stringify(clips);
  const transcribedKey = transcribedClipIds.join(",");
  const anchorsKey = JSON.stringify(
    getSteerAnchors(input.items, input.insertionPoint)
  );
  useEffect(() => {
    dispatch({
      type: "editor-context-changed",
      context: {
        animatic,
        targetClipMockup,
        clips: JSON.parse(clipsKey) as string[],
        transcribedClipIds:
          transcribedKey === "" ? [] : transcribedKey.split(","),
        diagramSnapshotId,
        ...(JSON.parse(anchorsKey) as ReturnType<typeof getSteerAnchors>),
      },
    });
  }, [
    animatic,
    targetClipMockup,
    clipsKey,
    transcribedKey,
    diagramSnapshotId,
    anchorsKey,
    dispatch,
  ]);

  return {
    state,
    /** What the teleprompter's Suggestion view shows, or `null`. */
    teleprompterSuggestion: getTeleprompterSuggestion(state),
    onToggleSource: (source: suggestionsReducer.Source) =>
      dispatch({ type: "source-toggled", source }),
    onRefresh: () => dispatch({ type: "refresh-clicked" }),
    onSteerClick: () => dispatch({ type: "steer-button-clicked" }),
    onSteerDraftChange: (text: string) =>
      dispatch({ type: "steer-draft-edited", text }),
    onSteerSubmit: () => dispatch({ type: "steer-submitted" }),
    onSteerDismiss: () => dispatch({ type: "steer-draft-dismissed" }),
    onSteerClear: () => dispatch({ type: "steer-cleared" }),
    onContextClick: () => dispatch({ type: "context-button-clicked" }),
    onContextDismiss: () => dispatch({ type: "context-modal-dismissed" }),
    onFilesPicked: (paths: string[]) =>
      dispatch({ type: "repo-files-picked", paths }),
  };
}

export type SuggestionsTab = ReturnType<typeof useSuggestions>;
