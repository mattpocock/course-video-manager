import { useEffect } from "react";
import { useEffectReducer } from "@/hooks/use-effect-reducer";
import type {
  Clip,
  FrontendId,
  FrontendInsertionPoint,
  TimelineItem,
} from "../clip-state-reducer";
import { useDeepLinkFocus } from "@/features/entity-links/use-deep-link-focus";
import { useCommentsByParent } from "@/features/animatic/animatic-comments";
import { editorDeepLinkCandidates } from "../deep-link-candidates";
import { useSectionReview } from "../section-review/section-review-context";
import {
  useOpenSectionReview,
  useSectionReviewState,
} from "../section-review/use-section-review-state";
import {
  makeVideoEditorReducer,
  type videoStateReducer,
} from "../video-state-reducer";

export const useVideoEditor = (props: {
  items: TimelineItem[];
  /** Every item, archived ones too — what a copied link may name. */
  allItems: TimelineItem[];
  clips: Clip[];
  insertionPoint: FrontendInsertionPoint;
  onClipsRemoved: (clipIds: FrontendId[]) => void;
  onClipsRetranscribe: (clipIds: FrontendId[]) => void;
  onTogglePauseForClip: (clipId: FrontendId) => void;
  onToggleZoomForClip: (clipId: FrontendId) => void;
  onMoveClip: (clipId: FrontendId, direction: "up" | "down") => void;
  onCreateVideoFromSelection: (
    clipIds: FrontendId[],
    chapterIds: FrontendId[],
    title: string,
    mode: "copy" | "move"
  ) => void;
  /** Whether the layout plays Clips back (`videoStateReducer.State.replay`). */
  replay: boolean;
}) => {
  const review = useSectionReviewState(props.items, props.replay);
  const [state, dispatch] = useEffectReducer<
    videoStateReducer.State,
    videoStateReducer.Action,
    videoStateReducer.Effect
  >(
    makeVideoEditorReducer(
      props.items.map((item) => item.frontendId),
      props.clips.map((clip) => clip.frontendId),
      props.items.flatMap((item) =>
        item.type === "clip-mockup" ? [item.frontendId] : []
      ),
      review.courseWalk
    ),
    {
      showLastFrameOfVideo: true,
      runningState: "paused",
      currentClipId: props.clips[0]?.frontendId,
      currentTimeInClip: 0,
      playheadRestarts: 0,
      selectedClipsSet: new Set<FrontendId>(),
      clipIdsPreloaded: new Set<FrontendId>(
        [props.clips[0]?.frontendId, props.clips[1]?.frontendId].filter(
          (id) => id !== undefined
        )
      ),
      playbackRate: 1,
      scrubSeekTime: undefined,
      replay: props.replay,
    },
    {
      "archive-clips": (_state, effect, _dispatch) => {
        props.onClipsRemoved(effect.clipIds);
      },
      "retranscribe-clips": (_state, effect, _dispatch) => {
        props.onClipsRetranscribe(effect.clipIds);
      },
      "toggle-pause-for-clip": (_state, effect, _dispatch) => {
        props.onTogglePauseForClip(effect.clipId);
      },
      "toggle-zoom-for-clip": (_state, effect, _dispatch) => {
        props.onToggleZoomForClip(effect.clipId);
      },
      "move-clip": (_state, effect, _dispatch) => {
        props.onMoveClip(effect.clipId, effect.direction);
      },
      "create-video-from-selection": (_state, effect, _dispatch) => {
        props.onCreateVideoFromSelection(
          effect.clipIds,
          effect.chapterIds,
          effect.title,
          effect.mode
        );
      },
      ...review.effects,
    }
  );

  useOpenSectionReview(review.review, dispatch);

  // The Clips live in the route's clip-state reducer; report each change so
  // this reducer can let go of a Clip that has left the timeline.
  const clipIdsKey = [
    ...props.clips.map((clip) => clip.frontendId),
    ...props.items.flatMap((item) =>
      item.type === "clip-mockup" ? [item.frontendId] : []
    ),
  ].join("\n");
  useEffect(() => {
    dispatch({
      type: "timeline-clips-changed",
      clipIds:
        clipIdsKey === "" ? [] : (clipIdsKey.split("\n") as FrontendId[]),
    });
  }, [clipIdsKey, dispatch]);

  // A copied link selects its item once it loads. A Comment's link waits for
  // the Comments, then opens its thread on the item it was left on.
  const sectionReview = useSectionReview();
  const commentsByParent = useCommentsByParent();
  useDeepLinkFocus({
    types: sectionReview?.commentsLoaded
      ? ["clip", "chapter", "clip-mockup", "clip-mockup-comment"]
      : ["clip", "chapter", "clip-mockup"],
    candidates: editorDeepLinkCandidates(props.allItems, commentsByParent),
    onFocus: (candidate) => {
      dispatch({
        type: "deep-link-target-found",
        itemId: candidate.key as FrontendId,
      });
      if (candidate.type === "clip-mockup-comment" && candidate.anchor) {
        sectionReview?.onCommentsOpenOn(candidate.anchor);
      }
    },
  });

  return {
    state,
    dispatch,
  };
};
