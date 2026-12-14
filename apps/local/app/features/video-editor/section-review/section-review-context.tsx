import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  useFetcher,
  useLocation,
  useNavigate,
  useNavigationType,
} from "react-router";
import { AnimaticCommentsProvider } from "@/features/animatic/animatic-comments";
import {
  NO_ANIMATIC_NEIGHBOURS,
  readAnimaticStartIntent,
  type AnimaticNeighbours,
  type AnimaticStart,
  type AnimaticStartIntent,
} from "@/features/animatic/animatic-course-walk";
import { useAnimaticPlaybackRate } from "@/features/animatic/animatic-playback-rate";
import type { AnimaticSectionRunTime } from "@/features/animatic/animatic-section-clock";
import {
  useAnimaticSubtitles,
  useAnimaticSubtitleStyle,
  type AnimaticSubtitleStyle,
} from "@/features/animatic/animatic-subtitles";
import type { loader } from "@/routes/api.videos.$videoId.section-review";

export interface ReviewSubtitles {
  showSubtitles: boolean;
  onShowSubtitles: (on: boolean) => void;
  style: AnimaticSubtitleStyle;
  onStyle: (next: AnimaticSubtitleStyle) => void;
}

interface SectionReview {
  filming: boolean;
  hydrated: boolean;
  commentsLoaded: boolean;
  neighbours: AnimaticNeighbours;
  sectionAround: AnimaticSectionRunTime | null;
  start: AnimaticStart | null;
  openVideo: (videoId: string, start: AnimaticStart) => void;
  rememberedPlaybackRate: number;
  rememberPlaybackRate: (playbackRate: number) => void;
  subtitles: ReviewSubtitles;
  commentsOpenOn: string | null;
  onCommentsOpenOn: (parentId: string | null) => void;
}

const SectionReviewContext = createContext<SectionReview | null>(null);

const NO_COMMENTS: [] = [];
const neverChanges = () => () => {};

export const useHydrated = () =>
  useSyncExternalStore(
    neverChanges,
    () => true,
    () => false
  );

const useReviewSubtitles = (): ReviewSubtitles => {
  const [showSubtitles, onShowSubtitles] = useAnimaticSubtitles();
  const [style, onStyle] = useAnimaticSubtitleStyle();
  return useMemo(
    () => ({ showSubtitles, onShowSubtitles, style, onStyle }),
    [showSubtitles, onShowSubtitles, style, onStyle]
  );
};

const useSectionReviewData = (videoId: string, filming: boolean) => {
  const { load, reset, data } = useFetcher<typeof loader>();
  const fetcher = useRef({ load, reset });
  fetcher.current = { load, reset };
  useEffect(() => {
    if (filming) fetcher.current.reset();
    else void fetcher.current.load(`/api/videos/${videoId}/section-review`);
  }, [videoId, filming]);
  return data ?? null;
};

const useStartOfThisWalk = (): AnimaticStart | null => {
  const navigationType = useNavigationType();
  const location = useLocation();
  const [start] = useState(() =>
    navigationType === "PUSH" ? readAnimaticStartIntent(location.state) : null
  );
  return start;
};

export const SectionReviewProvider = (props: {
  videoId: string;
  filming: boolean;
  children: ReactNode;
}) => {
  const data = useSectionReviewData(props.videoId, props.filming);
  const start = useStartOfThisWalk();
  const navigate = useNavigate();
  const hydrated = useHydrated();
  const subtitles = useReviewSubtitles();
  const [rememberedPlaybackRate, rememberPlaybackRate] =
    useAnimaticPlaybackRate();
  const [commentsOpenOn, onCommentsOpenOn] = useState<string | null>(null);

  const review = useMemo(
    (): SectionReview => ({
      filming: props.filming,
      hydrated,
      commentsLoaded: data !== null,
      neighbours: data?.neighbours ?? NO_ANIMATIC_NEIGHBOURS,
      sectionAround: data?.sectionAround ?? null,
      start,
      openVideo: (videoId, animaticStart) => {
        const state: AnimaticStartIntent = { animaticStart };
        void navigate(`/videos/${videoId}/edit`, { state });
      },
      rememberedPlaybackRate,
      rememberPlaybackRate,
      subtitles,
      commentsOpenOn,
      onCommentsOpenOn,
    }),
    [
      props.filming,
      hydrated,
      data,
      start,
      navigate,
      rememberedPlaybackRate,
      rememberPlaybackRate,
      subtitles,
      commentsOpenOn,
    ]
  );

  return (
    <SectionReviewContext.Provider value={review}>
      <AnimaticCommentsProvider comments={data?.comments ?? NO_COMMENTS}>
        {props.children}
      </AnimaticCommentsProvider>
    </SectionReviewContext.Provider>
  );
};

export const useSectionReview = () => useContext(SectionReviewContext);

export const useVisibleSectionReview = () => {
  const review = useSectionReview();
  return review && review.hydrated && !review.filming ? review : null;
};

export const usePlayerSubtitles = (): ReviewSubtitles => {
  const own = useReviewSubtitles();
  return useSectionReview()?.subtitles ?? own;
};
