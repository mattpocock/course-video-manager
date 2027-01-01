import { readFileSync } from "node:fs";
import {
  draftIdArg,
  draftIdOption,
  entityIdOption,
  optionalDraftId,
} from "../entity-id";
import { Args, Command, Options } from "@effect/cli";
import { Effect, Option } from "effect";
import { mergeTimeline } from "@cvm/core/lib/timeline";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { expectedRevOf, expectedRevOption } from "../expected-rev";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { PitchOperationsService } from "@/services/db-pitch-operations.server";
import {
  detail,
  emitGet,
  emitNdjson,
  emitObject,
  fullOption,
  notFound,
  parseError,
  rejectBothFlags,
  withName,
} from "@/cli/helpers";
import {
  DEFAULT_VIDEO_FORMAT,
  VIDEO_FORMATS,
} from "@/features/videos/video-format";
import {
  formatProseTranscript,
  toTimelineTranscriptItems,
  toTranscriptItems,
} from "@/lib/transcript-builder";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import {
  VIDEO_HELP,
  LIST_HELP,
  GET_HELP,
  TREE_HELP,
  TRANSCRIPT_HELP,
  CREATE_HELP,
  MOVE_HELP,
  UPDATE_HELP,
  ARCHIVE_HELP,
  UNARCHIVE_HELP,
} from "./video.help";
import { agentSessionsCommand } from "./video.agent-sessions";
import { chaptersCommand } from "./video.chapters";
import { exportCommand } from "./video.export";
import { clearAnimaticCommand } from "./video.clear-animatic";

// ---------------------------------------------------------------------------
// Shared fetch — return undefined for an absent row (CLI owns not-found).
// ---------------------------------------------------------------------------

const fetchVideoWithClips = (id: string) =>
  Effect.flatMap(VideoOperationsService, (svc) =>
    svc.getVideoWithClipsById(id)
  ).pipe(Effect.catchTag("NotFoundError", () => Effect.succeed(undefined)));

// ---------------------------------------------------------------------------
// Tree skeleton builder
// ---------------------------------------------------------------------------

interface TreeNode {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly children?: ReadonlyArray<TreeNode>;
}

/**
 * The skeleton is slim by default: a Clip node is just `{ id, kind }`, because
 * a Clip's only label is its transcribed `text`, and a few hundred of those is
 * a whole transcript — not a structure. `full` restores the old shape, where a
 * Clip node's `name` is its text.
 */
const buildVideoTree = (
  video: {
    id: string;
    title: string;
    clips: ReadonlyArray<{ id: string; order: string; text: string }>;
    chapters: ReadonlyArray<{ id: string; order: string; name: string }>;
  },
  depth: number,
  full: boolean
): TreeNode & { clipCount?: number; chapterCount?: number } => {
  const children: TreeNode[] = mergeTimeline(video).map((item) =>
    item.type === "clip"
      ? full
        ? { id: item.data.id, kind: "clip", name: item.data.text }
        : { id: item.data.id, kind: "clip" }
      : { id: item.data.id, kind: "chapter", name: item.data.name }
  );

  const node = full
    ? { id: video.id, kind: "video", name: video.title }
    : {
        id: video.id,
        kind: "video",
        name: video.title,
        clipCount: video.clips.length,
        chapterCount: video.chapters.length,
      };
  // Clips/Chapters are leaves; only the first level of children exists.
  if (depth >= 1) {
    return { ...node, children };
  }
  return node;
};

// ---------------------------------------------------------------------------
// Verbs
// ---------------------------------------------------------------------------

const archived = Options.boolean("archived");
const formatOption = Options.choice("format", [...VIDEO_FORMATS]).pipe(
  Options.withDescription(
    "Filter to a single Video Format: 'landscape' or 'short'."
  ),
  Options.optional
);

const withOldScript = <V extends { script: string | null }>(video: V) => {
  const { script, ...rest } = video;
  return script ? { ...rest, oldScript: script } : rest;
};

const listCmd = Command.make(
  "list",
  { archived, format: formatOption },
  ({ archived, format }) =>
    Effect.gen(function* () {
      const svc = yield* VideoOperationsService;
      const formatFilter = Option.getOrUndefined(format);
      const opts = formatFilter ? { format: formatFilter } : undefined;
      const videos = archived
        ? yield* svc.getArchivedStandaloneVideos(opts)
        : yield* svc.getAllStandaloneVideos(opts);
      yield* emitNdjson(videos.map((video) => withName(withOldScript(video))));
    })
).pipe(Command.withDescription(detail(LIST_HELP)));

const refs = draftIdArg("video").pipe(Args.repeated);

/**
 * `get` carries NO Clips. On a filmed Video they ran to ~350KB — every Clip
 * with its overlays, words and search vectors — which buried the row an agent
 * asked for and broke `jq` downstream. `clipCount` says whether there are any;
 * `cvm clip list --video <id>` is the read for the Clips themselves.
 */
const fetchVideoWithoutClips = (id: string) =>
  fetchVideoWithClips(id).pipe(
    Effect.map((video) => {
      if (video === undefined) return undefined;
      const { clips, ...rest } = video;
      return { ...withOldScript(rest), clipCount: clips.length };
    })
  );

const getCmd = Command.make(
  "get",
  { ids: refs, full: fullOption },
  ({ ids: refs, full }) =>
    Effect.flatMap(Effect.all(refs), (ids) =>
      emitGet({
        entity: "video",
        ids,
        includeMemory: full,
        fetch: fetchVideoWithoutClips,
      })
    )
).pipe(Command.withDescription(detail(GET_HELP)));

const treeId = draftIdArg("video");
const depth = Options.text("depth").pipe(Options.withDefault("1"));

const treeCmd = Command.make(
  "tree",
  { id: treeId, depth, full: fullOption },
  ({ id: ref, depth, full }) =>
    Effect.gen(function* () {
      const id = yield* ref;
      const levels =
        depth === "all"
          ? Number.POSITIVE_INFINITY
          : /^\d+$/.test(depth)
            ? Number.parseInt(depth, 10)
            : NaN;
      if (Number.isNaN(levels)) {
        return yield* parseError(
          `--depth must be a non-negative integer or "all" (got "${depth}")`,
          "video"
        );
      }
      const video = yield* fetchVideoWithClips(id);
      if (video === undefined) {
        return yield* notFound("video", id);
      }
      yield* emitObject(buildVideoTree(video, levels, full));
    })
).pipe(Command.withDescription(detail(TREE_HELP)));

const transcriptId = draftIdArg("video");

const withClipMockupsOption = Options.boolean("with-clip-mockups").pipe(
  Options.withDescription(
    "Add each active Clip Mockup's line, in timeline order, as a 'clipMockup' item."
  )
);

const transcriptCmd = Command.make(
  "transcript",
  { id: transcriptId, withClipMockups: withClipMockupsOption },
  ({ id: ref, withClipMockups }) =>
    Effect.gen(function* () {
      const id = yield* ref;
      const video = yield* fetchVideoWithClips(id);
      if (video === undefined) {
        return yield* notFound("video", id);
      }
      const items = withClipMockups
        ? toTimelineTranscriptItems(
            video.clips,
            video.chapters,
            yield* Effect.flatMap(ClipMockupOperationsService, (svc) =>
              svc.listClipMockupsByVideoId(video.id)
            )
          )
        : toTranscriptItems(video.clips, video.chapters);
      const transcript = formatProseTranscript(items);
      const wordCount = transcript ? transcript.split(/\s+/).length : 0;
      yield* emitObject({
        id: video.id,
        title: video.title,
        lessonId: video.lessonId,
        transcript,
        wordCount,
        items,
      });
    })
).pipe(Command.withDescription(detail(TRANSCRIPT_HELP)));

// ---------------------------------------------------------------------------
// Write verbs: create / move / update
// ---------------------------------------------------------------------------

const nameOption = Options.text("name").pipe(
  Options.withDescription("The Video's name (its 'title').")
);
const lessonOption = draftIdOption("lesson", "lesson").pipe(
  Options.withDescription(
    "Parent Lesson id (mutually exclusive with --pitch)."
  ),
  Options.optional
);
const pitchOption = entityIdOption("pitch", "pitch").pipe(
  Options.withDescription(
    "Parent Pitch id (mutually exclusive with --lesson)."
  ),
  Options.optional
);

/** Ensure a Lesson id exists (clean exit 2), else NotFound. */
const requireLesson = (lessonId: string) =>
  Effect.flatMap(LessonSectionOperationsService, (svc) =>
    svc
      .getLessonById(lessonId)
      .pipe(
        Effect.catchTag("NotFoundError", () => notFound("lesson", lessonId))
      )
  );

/** Ensure a Pitch id exists (clean exit 2), else NotFound. */
const requirePitch = (pitchId: string) =>
  Effect.flatMap(PitchOperationsService, (svc) =>
    svc
      .getPitch(pitchId)
      .pipe(Effect.catchTag("NotFoundError", () => notFound("pitch", pitchId)))
  );

const createFormatOption = Options.choice("format", [...VIDEO_FORMATS]).pipe(
  Options.withDescription(
    "The Video Format ('landscape' or 'short'). Standalone/pitch videos only; " +
      "not applicable with --lesson."
  ),
  Options.optional
);

const createCmd = Command.make(
  "create",
  {
    name: nameOption,
    lesson: lessonOption,
    pitch: pitchOption,
    format: createFormatOption,
  },
  ({ name, lesson, pitch, format }) =>
    Effect.gen(function* () {
      const lessonId = yield* optionalDraftId(lesson);
      if (name.trim() === "") {
        return yield* parseError("--name must not be empty", "video");
      }
      const pitchId = Option.getOrUndefined(pitch);
      const videoFormat = Option.getOrUndefined(format);
      yield* rejectBothFlags({
        a: lessonId,
        b: pitchId,
        flags: ["--lesson", "--pitch"],
        entity: "video",
      });

      if (lessonId !== undefined && videoFormat !== undefined) {
        return yield* parseError(
          "--format is not applicable with --lesson (lesson videos are " +
            "always landscape; Shorts are always standalone)",
          "video"
        );
      }

      const svc = yield* VideoOperationsService;

      if (lessonId !== undefined) {
        yield* requireLesson(lessonId);
        const created = yield* svc
          .createVideo(lessonId, { title: name, originalFootagePath: "" })
          .pipe(
            Effect.catchTag("VideoTitleTakenError", (e) =>
              parseError(e.message, "video")
            )
          );
        return yield* emitObject(created);
      }

      if (pitchId !== undefined) {
        yield* requirePitch(pitchId);
        const created = yield* svc.createStandaloneVideo({
          title: name,
          format: videoFormat ?? DEFAULT_VIDEO_FORMAT,
        });
        const linked = yield* svc.linkVideoToPitch({
          videoId: created.id,
          pitchId,
        });
        return yield* emitObject(linked);
      }

      const created = yield* svc.createStandaloneVideo({
        title: name,
        format: videoFormat ?? DEFAULT_VIDEO_FORMAT,
      });
      yield* emitObject(created);
    })
).pipe(Command.withDescription(detail(CREATE_HELP)));

const moveId = draftIdArg("video");

const moveCmd = Command.make(
  "move",
  { id: moveId, lesson: lessonOption, pitch: pitchOption },
  ({ id: ref, lesson, pitch }) =>
    Effect.gen(function* () {
      const id = yield* ref;
      const lessonId = yield* optionalDraftId(lesson);
      const pitchId = Option.getOrUndefined(pitch);
      yield* rejectBothFlags({
        a: lessonId,
        b: pitchId,
        flags: ["--lesson", "--pitch"],
        entity: "video",
      });
      if (lessonId === undefined && pitchId === undefined) {
        return yield* parseError(
          "move needs one of --lesson / --pitch",
          "video"
        );
      }

      const svc = yield* VideoOperationsService;
      yield* svc
        .getVideoRowById(id)
        .pipe(Effect.catchTag("NotFoundError", () => notFound("video", id)));

      if (lessonId !== undefined) {
        yield* requireLesson(lessonId);
        const moved = yield* svc
          .moveVideoToLesson({ videoId: id, lessonId })
          .pipe(
            Effect.catchTag("VideoTitleTakenError", (e) =>
              parseError(e.message, "video")
            )
          );
        return yield* emitObject(moved);
      }

      yield* requirePitch(pitchId!);
      const moved = yield* svc.linkVideoToPitch({
        videoId: id,
        pitchId: pitchId!,
      });
      yield* emitObject(moved);
    })
).pipe(Command.withDescription(detail(MOVE_HELP)));

const updateId = draftIdArg("video");
const updateNameOption = Options.text("name").pipe(
  Options.withDescription("The Video's new name (its 'title')."),
  Options.optional
);
const updateBodyOption = Options.text("body").pipe(
  Options.withDescription(
    "The Video's markdown body, inline (mutually exclusive with --body-file)."
  ),
  Options.optional
);
const updateBodyFileOption = Options.text("body-file").pipe(
  Options.withDescription(
    "Read the Video's markdown body from a file; '-' reads STDIN (mutually " +
      "exclusive with --body)."
  ),
  Options.optional
);
const updateDescriptionOption = Options.text("description").pipe(
  Options.withDescription(
    "The Video's SEO description (the 'video_description' column)."
  ),
  Options.optional
);
const updateSetupInstructionsOption = Options.text("setup-instructions").pipe(
  Options.withDescription(
    "The Video's Setup Instructions (a Markdown checklist), inline " +
      "(mutually exclusive with --setup-instructions-file)."
  ),
  Options.optional
);
const updateSetupInstructionsFileOption = Options.text(
  "setup-instructions-file"
).pipe(
  Options.withDescription(
    "Read the Video's Setup Instructions from a file; '-' reads STDIN " +
      "(mutually exclusive with --setup-instructions)."
  ),
  Options.optional
);
const updateFormatOption = Options.choice("format", [...VIDEO_FORMATS]).pipe(
  Options.withDescription(
    "The Video Format ('landscape' or 'short'). NOTE: setting a format " +
      "re-homes the video to standalone (NULLs its lessonId)."
  ),
  Options.optional
);
const updateFreeOption = Options.choice("free", ["on", "off"]).pipe(
  Options.withDescription(
    "Mark the Video a Free Video ('on') or not ('off'): released free on " +
      "YouTube and the AI Hero site. Only a flag: nothing publishes from it."
  ),
  Options.optional
);

/**
 * Read text from a file path, or from STDIN when the path is '-'. An unreadable
 * source is invalid input (exit 3), matching the CLI's treatment of other bad
 * flag values. `flag` names the option in the error (e.g. "--body-file").
 */
const readFileSource = (source: string, flag: string) =>
  Effect.try({
    try: () => readFileSync(source === "-" ? 0 : source, "utf8"),
    catch: () =>
      parseError(
        `could not read ${flag} ${source === "-" ? "(stdin)" : `"${source}"`}`,
        "video"
      ),
  });

const updateCmd = Command.make(
  "update",
  {
    id: updateId,
    name: updateNameOption,
    body: updateBodyOption,
    bodyFile: updateBodyFileOption,
    description: updateDescriptionOption,
    setupInstructions: updateSetupInstructionsOption,
    setupInstructionsFile: updateSetupInstructionsFileOption,
    format: updateFormatOption,
    free: updateFreeOption,
    expectedRev: expectedRevOption,
  },
  ({
    id: ref,
    name,
    body,
    bodyFile,
    description,
    setupInstructions,
    setupInstructionsFile,
    format,
    free,
    expectedRev,
  }) =>
    Effect.gen(function* () {
      const id = yield* ref;
      const expected = yield* expectedRevOf(expectedRev, "video");
      const newName = Option.getOrUndefined(name);
      const inlineBody = Option.getOrUndefined(body);
      const bodyFilePath = Option.getOrUndefined(bodyFile);
      const newDescription = Option.getOrUndefined(description);
      const inlineSetup = Option.getOrUndefined(setupInstructions);
      const setupFilePath = Option.getOrUndefined(setupInstructionsFile);
      const newFormat = Option.getOrUndefined(format);
      const freeFlag = Option.getOrUndefined(free);
      const newFree = freeFlag === undefined ? undefined : freeFlag === "on";

      yield* rejectBothFlags({
        a: inlineBody,
        b: bodyFilePath,
        flags: ["--body", "--body-file"],
        entity: "video",
      });
      yield* rejectBothFlags({
        a: inlineSetup,
        b: setupFilePath,
        flags: ["--setup-instructions", "--setup-instructions-file"],
        entity: "video",
      });

      if (
        newName === undefined &&
        inlineBody === undefined &&
        bodyFilePath === undefined &&
        newDescription === undefined &&
        inlineSetup === undefined &&
        setupFilePath === undefined &&
        newFormat === undefined &&
        newFree === undefined
      ) {
        return yield* parseError(
          "update needs at least one of --name / --body / --body-file / --description / --setup-instructions / --setup-instructions-file / --format / --free",
          "video"
        );
      }

      if (newName !== undefined && newName.trim() === "") {
        return yield* parseError("--name must not be empty", "video");
      }

      const newBody =
        bodyFilePath !== undefined
          ? yield* readFileSource(bodyFilePath, "--body-file")
          : inlineBody;

      const newSetupInstructions =
        setupFilePath !== undefined
          ? yield* readFileSource(setupFilePath, "--setup-instructions-file")
          : inlineSetup;

      const svc = yield* VideoOperationsService;
      yield* svc
        .getVideoRowById(id)
        .pipe(Effect.catchTag("NotFoundError", () => notFound("video", id)));

      const updated = yield* svc
        .updateVideoFields({
          videoId: id,
          fields: {
            title: newName,
            body: newBody,
            description: newDescription,
            setupInstructions: newSetupInstructions,
            format: newFormat,
            free: newFree,
          },
          expectedRev: expected,
        })
        .pipe(
          Effect.catchTag("VideoTitleTakenError", (e) =>
            parseError(e.message, "video")
          )
        );
      yield* emitObject(withOldScript(updated));
    })
).pipe(Command.withDescription(detail(UPDATE_HELP)));

// ---------------------------------------------------------------------------
// archive <id>
// ---------------------------------------------------------------------------

const archiveId = draftIdArg("video");

const archiveCmd = Command.make("archive", { id: archiveId }, ({ id: ref }) =>
  Effect.gen(function* () {
    const id = yield* ref;
    const svc = yield* VideoOperationsService;

    // Read first: an archived Video is still addressable here (unlike an
    // archived Lesson), so re-archiving one is invalid input rather than a
    // not-found — `video get` would happily return the very row we'd deny.
    const video = yield* svc
      .getVideoRowById(id)
      .pipe(Effect.catchTag("NotFoundError", () => notFound("video", id)));
    if (video.archived) {
      return yield* parseError(`video ${id} is already archived`, "video");
    }

    // deleteVideo is the ONE archive path for every Video, standalone or
    // lesson-bound; its Draft guard is what refuses a published Video
    // (NotDraftError, exit 3).
    const archived = yield* svc.deleteVideo(id);
    yield* emitObject(archived);
  })
).pipe(Command.withDescription(detail(ARCHIVE_HELP)));

// ---------------------------------------------------------------------------
// unarchive <id>
// ---------------------------------------------------------------------------

const unarchiveCmd = Command.make(
  "unarchive",
  { id: draftIdArg("video") },
  ({ id: ref }) =>
    Effect.gen(function* () {
      const id = yield* ref;
      const svc = yield* VideoOperationsService;

      // Mirrors archive: unarchiving a live Video is invalid input.
      const video = yield* svc
        .getVideoRowById(id)
        .pipe(Effect.catchTag("NotFoundError", () => notFound("video", id)));
      if (!video.archived) {
        return yield* parseError(`video ${id} is not archived`, "video");
      }

      const restored = yield* svc
        .unarchiveVideo(id)
        .pipe(
          Effect.catchTag("VideoTitleTakenError", (e) =>
            parseError(e.message, "video")
          )
        );
      yield* emitObject(restored);
    })
).pipe(Command.withDescription(detail(UNARCHIVE_HELP)));

// ---------------------------------------------------------------------------
// Noun command
// ---------------------------------------------------------------------------

export const videoCommand = Command.make("video").pipe(
  Command.withDescription(detail(VIDEO_HELP)),
  Command.withSubcommands([
    listCmd,
    getCmd,
    treeCmd,
    transcriptCmd,
    chaptersCommand,
    createCmd,
    moveCmd,
    updateCmd,
    archiveCmd,
    unarchiveCmd,
    clearAnimaticCommand,
    exportCommand,
    agentSessionsCommand,
  ])
);
