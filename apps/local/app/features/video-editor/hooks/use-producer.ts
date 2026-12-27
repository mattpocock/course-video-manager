import { useEffect, useMemo } from "react";
import { useEffectReducer } from "@/hooks/use-effect-reducer";
import type { AnimaticLine } from "@/features/animatic/animatic-lines";
import {
  formatAnimaticContext,
  formatClipMockupLine,
} from "@/features/article-writer/format-animatic-context";
import type { TeleprompterView } from "@/features/teleprompter/teleprompter-view";
import { readProducerReply } from "@/prompts/producer";
import { httpRequest } from "@/packages/http";
import type {
  FrontendInsertionPoint,
  TimelineItem,
} from "../clip-state-reducer";
import {
  createInitialProducerState,
  getProducerTeleprompterSuggestion,
  type producerReducer,
  producerStateReducer,
} from "../producer-reducer";
import {
  forgetProducerConversation,
  loadProducerConversation,
  saveProducerConversation,
} from "../producer-conversation-storage";
import { suggestionsOpenedBy } from "../suggestions-reducer";
import {
  getClipMockupAfterInsertionPoint,
  getClipTranscriptsBeforeInsertionPoint,
  getTranscribedClips,
} from "../video-editor-selectors";

export function useProducer(input: {
  videoId: string;
  tabShowing: boolean;
  teleprompterConnected: boolean;
  teleprompterView: TeleprompterView;
  animatic: AnimaticLine[];
  items: TimelineItem[];
  allItems: TimelineItem[];
  insertionPoint: FrontendInsertionPoint;
}) {
  const openedBy = suggestionsOpenedBy(input);
  const [state, dispatch] = useEffectReducer<
    producerReducer.State,
    producerReducer.Action,
    producerReducer.Effect
  >(
    producerStateReducer,
    () =>
      createInitialProducerState({
        videoId: input.videoId,
        saved: loadProducerConversation(),
      }),
    {
      "save-conversation": (_state, effect) =>
        saveProducerConversation(effect.conversation),
      "forget-conversation": () => forgetProducerConversation(),
      "stream-reply": (_state, effect, dispatch) => {
        const controller = new AbortController();
        const { turnId } = effect;
        (async () => {
          const res = await httpRequest(`/videos/${effect.videoId}/producer`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ entries: effect.entries }),
            signal: controller.signal,
          });
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let received = "";
          let sent = "";
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            received += decoder.decode(value, { stream: true });
            const { text } = readProducerReply(received);
            if (text !== sent) {
              sent = text;
              dispatch({ type: "reply-chunk-received", turnId, text });
            }
          }
          const { usage } = readProducerReply(received);
          dispatch({ type: "reply-finished", turnId, usage });
        })().catch(() => {
          if (!controller.signal.aborted) {
            dispatch({ type: "reply-failed", turnId });
          }
        });
        return () => controller.abort();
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
    teleprompterSuggestion: getProducerTeleprompterSuggestion(state),
    onRefresh: () => dispatch({ type: "refresh-clicked" }),
    onClear: () => dispatch({ type: "clear-clicked" }),
    onRetry: () => dispatch({ type: "retry-clicked" }),
    onSendMessage: (text: string) => dispatch({ type: "message-sent", text }),
  };
}

export type ProducerTab = ReturnType<typeof useProducer>;
