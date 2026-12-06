import { Command, Options } from "@effect/cli";
import {
  draftIdOption,
  entityIdArg,
  entityIdOption,
  optionalDraftId,
} from "../entity-id";
import { Effect, Option } from "effect";
import { BeatOperationsService } from "@/services/db-beat-operations.server";
import { PitchOperationsService } from "@/services/db-pitch-operations.server";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import {
  BEAT_KINDS,
  DEFAULT_BEAT_KIND,
} from "@cvm/core/features/beats/beat-kinds";
import {
  detail,
  emitNdjson,
  emitObject,
  fullOption,
  notFound,
  parseError,
  rejectBothFlags,
} from "@/cli/helpers";
import {
  HELP,
  LIST_HELP,
  ADD_HELP,
  UPDATE_HELP,
  MOVE_HELP,
  DELETE_HELP,
} from "./beat.help";
import { expectedRevOf, expectedRevOption } from "../expected-rev";
import { warnBeatDeprecated } from "./beat-deprecation";

// ---------------------------------------------------------------------------
// Options / Args
// ---------------------------------------------------------------------------

const videoListOption = draftIdOption("video", "video").pipe(
  Options.withDescription("The parent Video id whose Beat plan to list."),
  Options.optional
);

const lessonListOption = draftIdOption("lesson", "lesson").pipe(
  Options.withDescription(
    "The parent Lesson id whose Videos' Beat plans to list."
  ),
  Options.optional
);

const sectionListOption = draftIdOption("section", "section").pipe(
  Options.withDescription(
    "The parent Section id whose Lessons' Beat plans to list."
  ),
  Options.optional
);

const videoTargetOption = draftIdOption("video", "video").pipe(
  Options.withDescription("The target Video id for the Beat (required).")
);

const videoAddOption = draftIdOption("video", "video").pipe(
  Options.withDescription(
    "The target Video id (mutually exclusive with --pitch)."
  ),
  Options.optional
);

const pitchAddOption = entityIdOption("pitch", "pitch").pipe(
  Options.withDescription(
    "Target a Pitch's video instead of --video: resolves the pitch's single " +
      "video (auto-creating one if the pitch has none; error if it has more " +
      "than one). Mutually exclusive with --video."
  ),
  Options.optional
);

const kindOption = Options.choice("kind", [...BEAT_KINDS]).pipe(
  Options.withDescription(
    "Beat kind: definition|walkthrough|playthrough|quest|reaction|setup."
  ),
  Options.optional
);

const titleOption = Options.text("title").pipe(
  Options.withDescription("The Beat's short title label."),
  Options.optional
);

const descriptionOption = Options.text("description").pipe(
  Options.withDescription(
    "The Beat's free-text planning note (never published)."
  ),
  Options.optional
);

const beforeOption = entityIdOption("before", "beat").pipe(
  Options.withDescription(
    "Place immediately before this beat id (mutually exclusive with --after)."
  ),
  Options.optional
);

const afterOption = entityIdOption("after", "beat").pipe(
  Options.withDescription(
    "Place immediately after this beat id (mutually exclusive with --before)."
  ),
  Options.optional
);

/**
 * `Options.repeated` alone renders as REQUIRED in the USAGE line
 * (`--learning-goal text...`) although zero occurrences parse fine. The
 * default of `[]` changes nothing about parsing; it makes the usage line say
 * `[--learning-goal text...]`, which is the truth.
 */
const optionalLearningGoals = (description: string) =>
  Options.text("learning-goal").pipe(
    Options.withDescription(description),
    Options.repeated,
    Options.withDefault<ReadonlyArray<string>>([])
  );

const learningGoalOption = optionalLearningGoals(
  "Optional. Attach a Learning Goal by id (repeatable). Replaces the Beat's full set."
);

const learningGoalAddOption = optionalLearningGoals(
  "Optional. Attach a Learning Goal by id at creation time (repeatable)."
);

const clearLearningGoalsOption = Options.boolean("clear-learning-goals").pipe(
  Options.withDescription(
    "Detach every Learning Goal from this Beat (mutually exclusive with --learning-goal)."
  )
);

const idArg = entityIdArg("beat");

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const resolveBeforeBeatId = (params: {
  readonly videoId: string;
  readonly before: Option.Option<string>;
  readonly after: Option.Option<string>;
  readonly excludeId?: string;
}) =>
  Effect.gen(function* () {
    const before = Option.getOrUndefined(params.before);
    const after = Option.getOrUndefined(params.after);

    yield* rejectBothFlags({
      a: before,
      b: after,
      flags: ["--before", "--after"],
      entity: "beat",
    });
    if (before === undefined && after === undefined) {
      return null;
    }

    const svc = yield* BeatOperationsService;
    const rows = (yield* svc.listBeatsByVideoId(params.videoId)).filter(
      (s) => s.id !== params.excludeId
    );

    if (before !== undefined) {
      if (!rows.some((s) => s.id === before)) {
        return yield* notFound("beat", before);
      }
      return before;
    }

    const idx = rows.findIndex((s) => s.id === after);
    if (idx === -1) {
      return yield* notFound("beat", after!);
    }
    return rows[idx + 1]?.id ?? null;
  });

const resolveTargetVideoId = (params: {
  readonly video: Option.Option<string>;
  readonly pitch: Option.Option<string>;
}) =>
  Effect.gen(function* () {
    const video = Option.getOrUndefined(params.video);
    const pitch = Option.getOrUndefined(params.pitch);

    yield* rejectBothFlags({
      a: video,
      b: pitch,
      flags: ["--video", "--pitch"],
      entity: "beat",
    });
    if (video === undefined && pitch === undefined) {
      return yield* parseError(
        "beat add needs one of --video / --pitch",
        "beat"
      );
    }
    if (video !== undefined) {
      return video;
    }

    const pitchSvc = yield* PitchOperationsService;
    const row = yield* pitchSvc
      .getPitchWithVideos(pitch!)
      .pipe(Effect.catchTag("NotFoundError", () => notFound("pitch", pitch!)));
    if (row.archived) {
      return yield* notFound("pitch", pitch!);
    }

    const videos = row.videos;
    if (videos.length > 1) {
      return yield* parseError(
        `pitch ${pitch} has ${videos.length} videos — target one directly with --video <id>`,
        "beat"
      );
    }
    if (videos.length === 1) {
      return videos[0]!.id;
    }
    const created = yield* pitchSvc.createVideoFromPitch(pitch!);
    return created.id;
  });

const requireActiveBeat = (id: string) =>
  Effect.gen(function* () {
    const svc = yield* BeatOperationsService;
    const row = yield* svc
      .getBeatById(id)
      .pipe(Effect.catchTag("NotFoundError", () => notFound("beat", id)));
    if (row.archived) {
      return yield* notFound("beat", id);
    }
    return row;
  });

/**
 * Resolve repeated --learning-goal flags into a de-duplicated id list, failing
 * not-found (exit 2) for any id that does not name an ACTIVE Learning Goal.
 * Validating up front matters: the join table is FK-constrained, so an
 * unknown id would otherwise surface as an opaque DatabaseError (exit 4).
 */
const resolveLearningGoalIds = (learningGoalIds: readonly string[]) =>
  Effect.gen(function* () {
    const ids = [...new Set(learningGoalIds)];
    const svc = yield* LearningGoalOperationsService;
    yield* Effect.forEach(
      ids,
      (id) =>
        svc.getLearningGoalById(id).pipe(
          Effect.catchTag("NotFoundError", () => notFound("learningGoal", id)),
          Effect.flatMap((goal) =>
            goal.archived ? notFound("learningGoal", id) : Effect.void
          )
        ),
      { discard: true }
    );
    return ids;
  });

// ---------------------------------------------------------------------------
// Verbs
// ---------------------------------------------------------------------------

const listCmd = Command.make(
  "list",
  {
    video: videoListOption,
    lesson: lessonListOption,
    section: sectionListOption,
    full: fullOption,
  },
  ({ video, lesson, section, full }) =>
    Effect.gen(function* () {
      const svc = yield* BeatOperationsService;
      const videoId = yield* optionalDraftId(video);
      const lessonId = yield* optionalDraftId(lesson);
      const sectionId = yield* optionalDraftId(section);
      const scopeCount = [videoId, lessonId, sectionId].filter(
        (id) => id !== undefined
      ).length;
      if (scopeCount !== 1) {
        return yield* parseError(
          "beat list needs exactly one of --video / --lesson / --section",
          "beat"
        );
      }
      const rows =
        videoId !== undefined
          ? yield* svc.listBeatsByVideoId(videoId)
          : lessonId !== undefined
            ? yield* svc
                .listBeatsByScope({ lessonId })
                .pipe(
                  Effect.catchTag("NotFoundError", () =>
                    notFound("lesson", lessonId)
                  )
                )
            : yield* svc
                .listBeatsByScope({ sectionId: sectionId! })
                .pipe(
                  Effect.catchTag("NotFoundError", () =>
                    notFound("section", sectionId!)
                  )
                );
      // Compact by default: id/kind/title/learningGoalIds is what a planning
      // pass acts on. 'order' is omitted — the NDJSON stream is already
      // sorted by it, so the field would only repeat the row's own position.
      // --full adds order back plus description, videoId, archived and
      // createdAt.
      yield* emitNdjson(
        full
          ? rows
          : rows.map((r) => ({
              id: r.id,
              kind: r.kind,
              title: r.title,
              learningGoalIds: r.learningGoalIds,
            }))
      );
    })
).pipe(Command.withDescription(detail(LIST_HELP)));

const addCmd = Command.make(
  "add",
  {
    video: videoAddOption,
    pitch: pitchAddOption,
    kind: kindOption,
    title: titleOption,
    description: descriptionOption,
    before: beforeOption,
    after: afterOption,
    learningGoal: learningGoalAddOption,
  },
  ({ video, pitch, kind, title, description, before, after, learningGoal }) =>
    Effect.gen(function* () {
      yield* warnBeatDeprecated;
      const videoId = yield* resolveTargetVideoId({
        video: Option.fromNullable(yield* optionalDraftId(video)),
        pitch,
      });
      const beforeBeatId = yield* resolveBeforeBeatId({
        videoId,
        before,
        after,
      });
      // Validate every --learning-goal BEFORE the Beat exists: a bad id must
      // fail the whole verb, not leave behind an unlinked Beat the caller
      // then has to find and delete.
      const learningGoalIds = yield* resolveLearningGoalIds(learningGoal);
      const svc = yield* BeatOperationsService;
      const beat = yield* svc.createBeat(
        videoId,
        Option.getOrUndefined(kind) ?? DEFAULT_BEAT_KIND,
        beforeBeatId,
        Option.getOrUndefined(title) ?? "",
        Option.getOrUndefined(description) ?? ""
      );
      if (learningGoalIds.length === 0) {
        return yield* emitObject(beat);
      }
      const linked = yield* svc.setBeatLearningGoals(
        beat.id,
        learningGoalIds,
        "unchecked"
      );
      yield* emitObject(linked);
    })
).pipe(Command.withDescription(detail(ADD_HELP)));

const updateCmd = Command.make(
  "update",
  {
    id: idArg,
    title: titleOption,
    description: descriptionOption,
    kind: kindOption,
    learningGoal: learningGoalOption,
    clearLearningGoals: clearLearningGoalsOption,
    expectedRev: expectedRevOption,
  },
  ({
    id,
    title,
    description,
    kind,
    learningGoal,
    clearLearningGoals,
    expectedRev,
  }) =>
    Effect.gen(function* () {
      yield* warnBeatDeprecated;
      const t = Option.getOrUndefined(title);
      const d = Option.getOrUndefined(description);
      const k = Option.getOrUndefined(kind);

      yield* rejectBothFlags({
        a: learningGoal.length > 0 ? learningGoal : undefined,
        b: clearLearningGoals ? true : undefined,
        flags: ["--learning-goal", "--clear-learning-goals"],
        entity: "beat",
      });

      const touchesLearningGoals =
        learningGoal.length > 0 || clearLearningGoals;
      if (
        t === undefined &&
        d === undefined &&
        k === undefined &&
        !touchesLearningGoals
      ) {
        return yield* parseError(
          "update needs at least one of --title / --description / --kind / " +
            "--learning-goal / --clear-learning-goals",
          "beat"
        );
      }

      const expected = yield* expectedRevOf(expectedRev, "beat");
      const svc = yield* BeatOperationsService;
      yield* requireActiveBeat(id);
      const learningGoalIds = clearLearningGoals
        ? []
        : learningGoal.length > 0
          ? yield* resolveLearningGoalIds(learningGoal)
          : undefined;
      const row = yield* svc.updateBeat(
        id,
        { title: t, description: d, kind: k, learningGoalIds },
        expected
      );
      yield* emitObject(row);
    })
).pipe(Command.withDescription(detail(UPDATE_HELP)));

const moveCmd = Command.make(
  "move",
  {
    id: idArg,
    video: videoTargetOption,
    before: beforeOption,
    after: afterOption,
  },
  ({ id, video: videoRef, before, after }) =>
    Effect.gen(function* () {
      yield* warnBeatDeprecated;
      const video = yield* videoRef;
      const svc = yield* BeatOperationsService;
      yield* requireActiveBeat(id);
      const beforeBeatId = yield* resolveBeforeBeatId({
        videoId: video,
        before,
        after,
        excludeId: id,
      });
      const moved = yield* svc
        .moveBeat(id, video, beforeBeatId)
        .pipe(
          Effect.catchTag("NotFoundError", (e) =>
            notFound("beat", (e.params as { id?: string }).id ?? id)
          )
        );
      yield* emitObject(moved);
    })
).pipe(Command.withDescription(detail(MOVE_HELP)));

const deleteCmd = Command.make("delete", { id: idArg }, ({ id }) =>
  Effect.gen(function* () {
    yield* warnBeatDeprecated;
    const svc = yield* BeatOperationsService;
    yield* requireActiveBeat(id);
    yield* svc.deleteBeat(id);
    const archived = yield* svc
      .getBeatById(id)
      .pipe(Effect.catchTag("NotFoundError", () => notFound("beat", id)));
    yield* emitObject(archived);
  })
).pipe(Command.withDescription(detail(DELETE_HELP)));

export const beatCommand = Command.make("beat").pipe(
  Command.withDescription(detail(HELP)),
  Command.withSubcommands([listCmd, addCmd, updateCmd, moveCmd, deleteCmd])
);
