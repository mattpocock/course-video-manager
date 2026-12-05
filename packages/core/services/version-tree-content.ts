import { copiedVoice } from "../features/clip-mockups/voice-status.js";
import type {
  VersionTree,
  VersionTreeVideo,
} from "./db-version-copy.server.js";

type TreeSection = VersionTree[number];

const IGNORED_KEYS = new Set([
  "rev",
  "createdAt",
  "updatedAt",
  "diagramSources",
]);

const isDate = (value: unknown): value is { toISOString(): string } =>
  Object.prototype.toString.call(value) === "[object Date]";

const canonical = (
  value: unknown,
  tokens: ReadonlyMap<string, string>
): unknown => {
  if (Array.isArray(value)) return value.map((v) => canonical(v, tokens));
  if (typeof value === "string") return tokens.get(value) ?? value;
  if (isDate(value)) return value.toISOString();
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !IGNORED_KEYS.has(key))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, v]) => [key, canonical(v, tokens)])
  );
};

const indexTokens = (
  tokens: Map<string, string>,
  kind: string,
  rows: ReadonlyArray<{ readonly id: string }>
) => rows.forEach((row, i) => tokens.set(row.id, `${kind}#${i}`));

const unordered = (
  rows: ReadonlyArray<object>,
  tokens: ReadonlyMap<string, string>
) =>
  rows
    .map((row) => JSON.stringify(canonical({ ...row, id: "row" }, tokens)))
    .sort();

export const goalKeysOf = (sections: ReadonlyArray<TreeSection>) =>
  new Map(
    sections.flatMap((section) =>
      section.learningGoals.map(
        (goal, i) => [goal.id, `${section.lineageId}#${i}`] as const
      )
    )
  );

export const goalsContentKey = (goals: TreeSection["learningGoals"]) => {
  const tokens = new Map<string, string>();
  indexTokens(tokens, "goal", goals);
  return JSON.stringify(
    goals.map(({ sectionId: _sectionId, ...goal }) => canonical(goal, tokens))
  );
};

export const videoContentKey = (
  video: VersionTreeVideo,
  goalKeys: ReadonlyMap<string, string>
) => {
  const tokens = new Map<string, string>([[video.id, "video"]]);
  indexTokens(tokens, "clip", video.clips);
  indexTokens(tokens, "chapter", video.chapters);
  indexTokens(tokens, "beat", video.beats);
  indexTokens(tokens, "clipMockup", video.clipMockups);
  indexTokens(tokens, "clipMockupChapter", video.clipMockupChapters);
  return JSON.stringify({
    clips: video.clips.map(
      ({
        webLinks,
        transcriptWords,
        overlays,
        layers,
        agentSessionEntries,
        ...clip
      }) => ({
        clip: canonical(clip, tokens),
        webLinks: unordered(webLinks, tokens),
        transcriptWords: unordered(transcriptWords, tokens),
        overlays: unordered(overlays, tokens),
        layers: unordered(layers, tokens),
        agentSessionEntries: unordered(agentSessionEntries, tokens),
      })
    ),
    chapters: canonical(video.chapters, tokens),
    beats: video.beats.map(({ beatLearningGoals, ...beat }) => ({
      beat: canonical(beat, tokens),
      goals: beatLearningGoals
        .flatMap((link) => goalKeys.get(link.learningGoalId) ?? [])
        .sort(),
    })),
    clipMockups: canonical(
      video.clipMockups.map((mockup) => ({
        ...mockup,
        ...copiedVoice(mockup),
      })),
      tokens
    ),
    clipMockupChapters: canonical(video.clipMockupChapters, tokens),
    clipMockupComments: unordered(
      video.clipMockupComments.filter(
        (comment) =>
          tokens.has(comment.clipMockupId ?? "") ||
          tokens.has(comment.clipMockupChapterId ?? "")
      ),
      tokens
    ),
    thumbnails: unordered(video.thumbnails, tokens),
  });
};

export const linkedGoalIds = (video: VersionTreeVideo) =>
  video.beats.flatMap((beat) =>
    beat.beatLearningGoals.map((link) => link.learningGoalId)
  );
