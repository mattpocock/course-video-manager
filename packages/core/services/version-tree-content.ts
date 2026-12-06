import { copiedVoice } from "../features/clip-mockups/voice-status.js";
import type {
  VersionGoals,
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

export const goalKeysOf = (goals: VersionGoals) =>
  new Map(goals.map((goal, i) => [goal.id, `goal#${i}`] as const));

const lessonTokens = (sections: ReadonlyArray<TreeSection>) =>
  new Map(
    sections.flatMap((section) =>
      section.lessons.map(
        (lesson) => [lesson.id, `lesson:${lesson.lineageId}`] as const
      )
    )
  );

export const goalsContentKey = (
  goals: VersionGoals,
  sections: ReadonlyArray<TreeSection>,
  dependencies: ReadonlyArray<{
    readonly dependentId: string;
    readonly prerequisiteId: string;
  }>
) => {
  const tokens = lessonTokens(sections);
  indexTokens(tokens, "goal", goals);
  return JSON.stringify({
    goals: goals.map((goal) => canonical(goal, tokens)),
    dependencies: unordered(
      dependencies.map(({ dependentId, prerequisiteId }) => ({
        dependentId,
        prerequisiteId,
      })),
      tokens
    ),
  });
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
    chapters: video.chapters.map(({ chapterLearningGoals, ...chapter }) => ({
      chapter: canonical(chapter, tokens),
      goals: chapterLearningGoals
        .flatMap((link) => goalKeys.get(link.learningGoalId) ?? [])
        .sort(),
    })),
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
          tokens.has(comment.clipMockupChapterId ?? "") ||
          tokens.has(comment.chapterId ?? "")
      ),
      tokens
    ),
    thumbnails: unordered(video.thumbnails, tokens),
  });
};

export const linkedGoalIds = (video: VersionTreeVideo) => [
  ...video.beats.flatMap((beat) =>
    beat.beatLearningGoals.map((link) => link.learningGoalId)
  ),
  ...video.chapters.flatMap((chapter) =>
    chapter.chapterLearningGoals.map((link) => link.learningGoalId)
  ),
];
