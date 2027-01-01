import { splitSubtitleSegments } from "@/lib/subtitle-chunks";
import type { VideoFormat } from "@/features/videos/video-format";
import { SUBTITLE_LENGTH_IN_CHARS } from "@/features/animatic/animatic-subtitles";

export interface FootageMockWord {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface FootageMockCue {
  readonly fromSeconds: number;
  readonly toSeconds: number;
  readonly text: string;
}

type ClipSpan = {
  readonly sourceStartTime: number;
  readonly sourceEndTime: number;
};

export const footageMockSeconds = (clip: ClipSpan): number =>
  Math.max(0, clip.sourceEndTime - clip.sourceStartTime);

export const footageMockSeekSeconds = (
  clip: ClipSpan,
  scrubSeekTime: number
): number =>
  Math.min(
    footageMockSeconds(clip),
    Math.max(0, scrubSeekTime - clip.sourceStartTime)
  );

const normalise = (text: string) => text.replace(/\s+/g, " ").trim();

const cuesFromWords = (
  words: readonly FootageMockWord[],
  durationSeconds: number,
  limit: number
): FootageMockCue[] => {
  const phrases: { fromSeconds: number; words: string[] }[] = [];
  for (const word of words) {
    const text = normalise(word.text);
    if (text === "" || word.start >= durationSeconds) continue;
    const last = phrases.at(-1);
    if (last && [...last.words, text].join(" ").length <= limit) {
      last.words.push(text);
    } else {
      phrases.push({ fromSeconds: Math.max(0, word.start), words: [text] });
    }
  }
  return phrases.map((phrase, index) => ({
    fromSeconds: phrase.fromSeconds,
    toSeconds: phrases[index + 1]?.fromSeconds ?? durationSeconds,
    text: phrase.words.join(" "),
  }));
};

export const footageMockCues = (input: {
  readonly text: string;
  readonly durationSeconds: number;
  readonly words: readonly FootageMockWord[];
  readonly format: VideoFormat;
}): FootageMockCue[] => {
  const limit = SUBTITLE_LENGTH_IN_CHARS[input.format];
  const fromWords = cuesFromWords(input.words, input.durationSeconds, limit);
  if (fromWords.length > 0) return fromWords;

  const text = normalise(input.text);
  if (text === "") return [];
  return splitSubtitleSegments(
    { start: 0, end: input.durationSeconds, text },
    limit
  )
    .filter((chunk) => chunk.text !== "")
    .map((chunk) => ({
      fromSeconds: chunk.start,
      toSeconds: chunk.end,
      text: chunk.text,
    }));
};

export const footageMockCueAt = (
  cues: readonly FootageMockCue[],
  seconds: number
): string | null =>
  cues.find((cue) => cue.fromSeconds <= seconds && seconds < cue.toSeconds)
    ?.text ?? null;
