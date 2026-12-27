import { useEffect, useMemo } from "react";
import { useEffectReducer } from "@/hooks/use-effect-reducer";
import type { AnimaticLine } from "@/features/animatic/animatic-lines";
import {
  formatAnimaticContext,
  formatClipMockupLine,
} from "@/features/article-writer/format-animatic-context";
import type { TeleprompterView } from "@/features/teleprompter/teleprompter-view";
import {
  readFilmingAgentReply,
  readResolvedContext,
} from "@/prompts/filming-agent";
import { httpRequest } from "@/packages/http";
import { isImageFilePath } from "@/lib/image-file-path";
import { subscribeActiveDiagramText } from "@/lib/diagram-window";
import type { FsData } from "../components/deferred-fs-panels";
import type {
  FrontendInsertionPoint,
  TimelineItem,
} from "../clip-state-reducer";
import {
  createInitialFilmingAgentState,
  getFilmingAgentTeleprompterSuggestion,
  type filmingAgentReducer,
  filmingAgentStateReducer,
} from "../filming-agent-reducer";
import {
  forgetFilmingAgentConversation,
  loadFilmingAgentConversation,
  saveFilmingAgentConversation,
} from "../filming-agent-conversation-storage";
import { suggestionsOpenedBy } from "../suggestions-reducer";
import {
  readIncludedSources,
  readPickedFiles,
  writeIncludedSources,
  writePickedFiles,
} from "./use-suggestions";
import {
  getClipMockupAfterInsertionPoint,
  getClipTranscriptsBeforeInsertionPoint,
  getTranscribedClips,
} from "../video-editor-selectors";

export function useFilmingAgent(input: {
  videoId: string;
  videoTitle: string;
  tabShowing: boolean;
  teleprompterConnected: boolean;
  teleprompterView: TeleprompterView;
  animatic: AnimaticLine[];
  items: TimelineItem[];
  allItems: TimelineItem[];
  insertionPoint: FrontendInsertionPoint;
  fsData: FsData;
  previousVideoClips: string[];
}) {
  const openedBy = suggestionsOpenedBy(input);
  const [state, dispatch] = useEffectReducer<
    filmingAgentReducer.State,
    filmingAgentReducer.Action,
    filmingAgentReducer.Effect
  >(
    filmingAgentStateReducer,
    () =>
      createInitialFilmingAgentState({
        videoId: input.videoId,
        videoTitle: input.videoTitle,
        saved: loadFilmingAgentConversation(),
        included: readIncludedSources(),
        pickedFiles: readPickedFiles(input.videoId),
        previousVideoClips: input.previousVideoClips,
      }),
    {
      "save-conversation": (_state, effect) =>
        saveFilmingAgentConversation(effect.conversation),
      "forget-conversation": () => forgetFilmingAgentConversation(),
      "stream-reply": (_state, effect, dispatch) => {
        const controller = new AbortController();
        const { turnId } = effect;
        (async () => {
          const res = await httpRequest(
            `/videos/${effect.videoId}/filming-agent`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ entries: effect.entries }),
              signal: controller.signal,
            }
          );
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let received = "";
          let sent = "";
          let resolvedCount = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            received += decoder.decode(value, { stream: true });
            const resolved = readResolvedContext(received);
            for (const entry of resolved.slice(resolvedCount)) {
              dispatch({ type: "context-resolved", ...entry });
            }
            resolvedCount = resolved.length;
            const { text } = readFilmingAgentReply(received);
            if (text !== sent) {
              sent = text;
              dispatch({ type: "reply-chunk-received", turnId, text });
            }
          }
          const { usage } = readFilmingAgentReply(received);
          dispatch({ type: "reply-finished", turnId, usage });
        })().catch(() => {
          if (!controller.signal.aborted) {
            dispatch({ type: "reply-failed", turnId });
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
    }
  );

  useEffect(() => {
    dispatch(
      openedBy === null
        ? { type: "suggestions-closed" }
        : { type: "suggestions-opened" }
    );
  }, [openedBy, dispatch]);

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
  const clipsNow = getClipTranscriptsBeforeInsertionPoint(
    input.items,
    input.insertionPoint
  );
  const clips = useMemo(() => clipsNow, [JSON.stringify(clipsNow)]);
  const transcribedNow = getTranscribedClips(input.items);
  const transcribed = useMemo(
    () => transcribedNow,
    [JSON.stringify(transcribedNow)]
  );
  const listening = openedBy !== null;

  useEffect(() => {
    if (!listening) return;
    return subscribeActiveDiagramText((text) =>
      dispatch({ type: "diagram-text-changed", text })
    );
  }, [listening, dispatch]);

  const { videoId, fsData } = input;
  useEffect(() => {
    if (!listening) return;
    let live = true;
    fsData
      .then((data) => {
        if (!live) return;
        dispatch({
          type: "repo-files-listed",
          videoId,
          files: data.files
            .filter((file) => !isImageFilePath(file.path))
            .map((file) => ({ path: file.path, size: file.size })),
        });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [listening, fsData, videoId, dispatch]);
  useEffect(() => {
    if (!listening) return;
    dispatch({
      type: "editor-context-changed",
      context: {
        animatic,
        targetClipMockup,
        clips,
        transcribed,
      },
    });
  }, [listening, animatic, targetClipMockup, clips, transcribed, dispatch]);

  return {
    state,
    teleprompterSuggestion: getFilmingAgentTeleprompterSuggestion(state),
    onRefresh: () => dispatch({ type: "refresh-clicked" }),
    onClear: () => dispatch({ type: "clear-clicked" }),
    onRetry: () => dispatch({ type: "retry-clicked" }),
    onSendMessage: (text: string) => dispatch({ type: "message-sent", text }),
    onToggleSource: (source: filmingAgentReducer.ToggleableSource) =>
      dispatch({ type: "source-toggled", source }),
    onContextClick: () => dispatch({ type: "context-button-clicked" }),
    onContextDismiss: () => dispatch({ type: "context-modal-dismissed" }),
    onFilesPicked: (paths: string[]) =>
      dispatch({ type: "repo-files-picked", paths }),
  };
}

export type FilmingAgentTab = ReturnType<typeof useFilmingAgent>;
