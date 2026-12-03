import { Effect } from "effect";
import { loadOtherVideosQuizIds } from "@/services/course-quiz-ids.server";
import path from "path";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { VersionOperationsService } from "@/services/db-version-operations.server";
import { LinkAuthOperationsService } from "@/services/db-link-auth-operations.server";
import { BeatOperationsService } from "@/services/db-beat-operations.server";
import {
  toTranscriptItems,
  formatProseTranscript,
  buildTranscript,
  listClipDiagramTexts,
  type ClipDiagramTextEntry,
} from "@/lib/transcript-builder";
import { sortByOrder } from "@/lib/sort-by-order";
import type { BeatKind } from "@/features/beats/beat-kinds";
import { deriveVideoRole, type VideoRole } from "./lesson-warnings";
import type { AnimaticLine } from "@/features/animatic/animatic-lines";
import { loadAnimaticLines } from "@/services/animatic-lines.server";
import { listVideoFiles, videoFilesDirectory } from "@/services/video-files";
import { projectVersionPaths } from "@/services/path-projection";
import type {
  IndexedClip,
  SectionWithWordCount,
} from "@/features/article-writer/types";
import type { CourseStructure } from "@/components/video-context-panel";

export interface VideoPostingContext {
  videoTitle: string;
  pitchId: string | null;
  /** The YouTube Draft as last saved; null fields were never saved. */
  youtubeDraft: { title: string | null; description: string | null };
  transcriptWordCount: number;
  chapters: SectionWithWordCount[];
  files: Array<{ path: string; size: number; defaultEnabled: boolean }>;
  isStandalone: boolean;
  courseStructure: CourseStructure | null;
  links: Array<{
    id: string;
    title: string;
    url: string;
    description: string | null;
    createdAt: Date;
  }>;
}

export const loadVideoPostingContext = Effect.fn("loadVideoPostingContext")(
  function* (videoId: string) {
    const videoOps = yield* VideoOperationsService;
    const courseOps = yield* CourseOperationsService;
    const versionOps = yield* VersionOperationsService;
    const linkAuthOps = yield* LinkAuthOperationsService;

    const [video, globalLinks] = yield* Effect.all(
      [videoOps.getVideoWithClipsById(videoId), linkAuthOps.getLinks()],
      { concurrency: "unbounded" }
    );

    const items = toTranscriptItems(video.clips, video.chapters);
    const transcript = formatProseTranscript(items).trim();
    const transcriptWordCount = transcript ? transcript.split(/\s+/).length : 0;

    const sectionsWithWordCount = computeChapterWordCounts(
      video.clips,
      video.chapters
    );

    const lesson = video.lesson;
    const files = yield* listVideoFiles(video.lineageId);
    const youtubeDraft = {
      title: video.youtubeDraftTitle,
      description: video.youtubeDraftDescription,
      rev: video.rev,
    };

    if (!lesson) {
      return {
        videoTitle: video.title,
        pitchId: video.pitchId ?? null,
        youtubeDraft,
        transcriptWordCount,
        chapters: sectionsWithWordCount,
        files,
        isStandalone: true,
        courseStructure: null as CourseStructure | null,
        links: globalLinks,
      } satisfies VideoPostingContext;
    }

    const section = lesson.section;
    const relLessonDir = yield* versionOps.resolveLessonDir(lesson.id);
    const [currentSectionPath = "", currentLessonPath = ""] =
      relLessonDir.split("/");

    const courseStructure = yield* loadCourseStructure(
      courseOps,
      section.repoVersion.repoId,
      section.repoVersion.id,
      currentSectionPath,
      currentLessonPath
    );

    return {
      videoTitle: video.title,
      pitchId: video.pitchId ?? null,
      youtubeDraft,
      transcriptWordCount,
      chapters: sectionsWithWordCount,
      files,
      isStandalone: false,
      courseStructure,
      links: globalLinks,
    } satisfies VideoPostingContext;
  }
);

function computeChapterWordCounts(
  clips: readonly { order: string; text: string | null }[],
  chapters: readonly { id: string; order: string; name: string }[]
): SectionWithWordCount[] {
  type ClipItem = { type: "clip"; order: string; text: string | null };
  type ChapterItem = {
    type: "chapter";
    order: string;
    id: string;
    name: string;
  };

  const sortedItems = sortByOrder<ClipItem | ChapterItem>([
    ...clips.map((clip): ClipItem => ({
      type: "clip",
      order: clip.order,
      text: clip.text,
    })),
    ...chapters.map((ch): ChapterItem => ({
      type: "chapter",
      order: ch.order,
      id: ch.id,
      name: ch.name,
    })),
  ]);

  const sections: SectionWithWordCount[] = [];
  let currentSectionIndex = -1;

  for (const item of sortedItems) {
    if (item.type === "chapter") {
      currentSectionIndex = sections.length;
      sections.push({
        id: item.id,
        name: item.name,
        order: item.order,
        wordCount: 0,
      });
    } else if (item.text && currentSectionIndex >= 0) {
      sections[currentSectionIndex]!.wordCount += item.text.split(/\s+/).length;
    }
  }

  return sections;
}

function loadCourseStructure(
  courseOps: CourseOperationsService,
  repoId: string,
  versionId: string,
  currentSectionPath: string,
  currentLessonPath: string
) {
  return Effect.gen(function* () {
    const repoWithSections = yield* courseOps.getCourseStructureById(repoId);
    const matchingVersion = repoWithSections?.versions.find(
      (v) => v.id === versionId
    );

    if (!matchingVersion) {
      return null;
    }

    const derivedPaths = projectVersionPaths(matchingVersion.sections);

    return {
      repoName: repoWithSections!.name,
      currentSectionPath,
      currentLessonPath,
      sections: matchingVersion.sections.map((s) => ({
        path: derivedPaths.get(s.id) ?? s.title,
        lessons: s.lessons.map((l) => ({
          path: derivedPaths.get(l.id) ?? l.title,
          description: l.description || undefined,
        })),
      })),
    } satisfies CourseStructure;
  });
}

export interface WriterContextData {
  transcript: string;
  transcriptWordCount: number;
  indexedClips: IndexedClip[];
  memory: string;
  repoId: string | null;
  fullPath: string;
  files: Array<{ path: string; size: number; defaultEnabled: boolean }>;
  chapters: SectionWithWordCount[];
  isStandalone: boolean;
  /** The video's title — the last segment of the writer modal's breadcrumb. */
  videoTitle: string;
  courseStructure: CourseStructure | null;
  links: Array<{
    id: string;
    title: string;
    url: string;
    description: string | null;
    createdAt: Date;
  }>;
  beats: Array<{
    kind: BeatKind;
    title: string;
    description: string;
  }>;
  /** The video's script — the base Matt improvised from. Empty when unwritten. */
  script: string;
  /**
   * The video's Animatic read as lines, in Animatic order: every Clip Mockup
   * line and Clip Mockup Chapter, each carrying its Clip Mockup Comments.
   * Empty when the video has no Clip Mockups.
   */
  animaticLines: AnimaticLine[];
  /**
   * The text of the diagram each clip pins, annotated where it changes — what
   * the writer's transcript carries when diagram text is switched on.
   */
  diagramTexts: ClipDiagramTextEntry[];
  /** Quiz ids owned by other videos in this course. */
  quizIds: string[];
  /** The video's role in its lesson, read off its title — picks the writer's default mode. */
  videoRole: VideoRole;
}

export const loadWriterContext = Effect.fn("loadWriterContext")(function* (
  videoId: string
) {
  const videoOps = yield* VideoOperationsService;
  const courseOps = yield* CourseOperationsService;
  const versionOps = yield* VersionOperationsService;
  const linkAuthOps = yield* LinkAuthOperationsService;
  const beatOps = yield* BeatOperationsService;

  const [video, globalLinks, rawBeats, animaticLines] = yield* Effect.all(
    [
      videoOps.getVideoWithClipsById(videoId),
      linkAuthOps.getLinks(),
      beatOps.listBeatsByVideoId(videoId),
      loadAnimaticLines(videoId),
    ],
    { concurrency: "unbounded" }
  );

  // Setup beats DO reach the Article Writer's context: they're not viewer-
  // facing (they never enter published output), but the Writer's context is
  // author-facing, not viewer-facing, and knowing what the playground repo
  // needs at this point is useful context for the author (issue #1631).
  const beats = rawBeats.map((b) => ({
    kind: b.kind as BeatKind,
    title: b.title,
    description: b.description ?? "",
  }));

  const { indexedClips, transcript, wordCount, sections } = buildTranscript(
    video.clips,
    video.chapters
  );

  const diagramTexts = listClipDiagramTexts(video.clips);

  const videoRole = deriveVideoRole(video.title);
  const lesson = video.lesson;
  const files = yield* listVideoFiles(video.lineageId);
  const fullPath = path.resolve(videoFilesDirectory(video.lineageId));

  if (!lesson) {
    return {
      transcript,
      transcriptWordCount: wordCount,
      indexedClips,
      memory: "",
      repoId: null,
      fullPath,
      files,
      chapters: sections,
      isStandalone: true,
      videoTitle: video.title,
      courseStructure: null,
      links: globalLinks,
      beats,
      script: video.script ?? "",
      animaticLines,
      diagramTexts,
      quizIds: [],
      videoRole,
    } satisfies WriterContextData;
  }

  const section = lesson.section;
  const relLessonDir = yield* versionOps.resolveLessonDir(lesson.id);
  const [currentSectionPath = "", currentLessonPath = ""] =
    relLessonDir.split("/");

  const quizIds = yield* loadOtherVideosQuizIds({
    versionId: section.repoVersion.id,
    videoId,
  });

  const [courseStructure, repoWithSections] = yield* Effect.all(
    [
      loadCourseStructure(
        courseOps,
        section.repoVersion.repoId,
        section.repoVersion.id,
        currentSectionPath,
        currentLessonPath
      ),
      courseOps.getCourseStructureById(section.repoVersion.repoId),
    ],
    { concurrency: "unbounded" }
  );

  return {
    transcript,
    transcriptWordCount: wordCount,
    indexedClips,
    memory: repoWithSections?.memory ?? "",
    repoId: section.repoVersion.repoId,
    fullPath,
    files,
    chapters: sections,
    isStandalone: false,
    videoTitle: video.title,
    courseStructure,
    links: globalLinks,
    beats,
    script: video.script ?? "",
    animaticLines,
    diagramTexts,
    quizIds,
    videoRole,
  } satisfies WriterContextData;
});
