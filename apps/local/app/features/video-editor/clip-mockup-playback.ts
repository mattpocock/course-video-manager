import {
  VIDEO_FORMAT_DIMENSIONS,
  type VideoFormat,
} from "@/features/videos/video-format";
import {
  clipMockupSpeechSeconds,
  segmentFrames,
  type AnimaticClipMockup,
  type AnimaticSegment,
} from "@/features/animatic/animatic-timeline";
import type {
  ClipMockupOnTimeline,
  FrontendId,
  TimelineItem,
} from "./clip-state-reducer";

const toAnimaticClipMockup = (
  mockup: ClipMockupOnTimeline,
  position: number
): AnimaticClipMockup => ({
  id: mockup.clipMockupId,
  line: mockup.line,
  position,
  chapterId: null,
  durationSeconds: mockup.durationSeconds,
  voiceStatus: mockup.voiceStatus,
  voiceError: mockup.voiceError,
  imageUrl: mockup.imageUrl,
  audioUrl: mockup.audioUrl,
  imageMissing: mockup.imageMissing,
  audioMissing: mockup.audioUrl === null,
  speechStartSeconds: mockup.speechStartSeconds,
});

const segmentOf = (
  mockup: ClipMockupOnTimeline,
  position: number
): AnimaticSegment => {
  const animaticClipMockup = toAnimaticClipMockup(mockup, position);
  return {
    mockup: animaticClipMockup,
    startFrame: 0,
    ...segmentFrames(clipMockupSpeechSeconds(animaticClipMockup)),
  };
};

export const clipMockupPlayback = (
  mockup: ClipMockupOnTimeline,
  position: number,
  format: VideoFormat
) => {
  const segment = segmentOf(mockup, position);
  const size = VIDEO_FORMAT_DIMENSIONS[format];
  return {
    segment,
    durationInFrames: segment.durationInFrames,
    compositionWidth: size.width,
    compositionHeight: size.height,
  };
};

export const clipMockupAudioPrefetch = (
  items: readonly TimelineItem[],
  currentId: FrontendId | undefined
): { segments: AnimaticSegment[]; activeIndex: number } => {
  const segments: AnimaticSegment[] = [];
  let activeIndex = -1;
  let reachedCurrent = currentId === undefined;
  for (const item of items) {
    if (item.frontendId === currentId) {
      reachedCurrent = true;
      if (item.type === "clip-mockup") activeIndex = segments.length;
    }
    if (item.type !== "clip-mockup") continue;
    if (!reachedCurrent) activeIndex = segments.length;
    segments.push(segmentOf(item, segments.length + 1));
  }
  return { segments, activeIndex };
};
