import { Args, Command, Options } from "@effect/cli";
import { entityIdArg, entityIdOption, draftIdOption } from "../entity-id";
import { Effect, Option } from "effect";
import {
  ClipMockupCommentOperationsService,
  type ClipMockupCommentTarget,
} from "@/services/db-clip-mockup-comment-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import {
  detail,
  emitGet,
  emitNdjson,
  emitObject,
  notFound,
  parseError,
} from "@/cli/helpers";
import {
  ADD_HELP,
  DELETE_HELP,
  GET_HELP,
  HELP,
  LIST_HELP,
  UPDATE_HELP,
} from "./clip-mockup-comment.help";

/**
 * `cvm clip-mockup-comment` — the author's notes pinned to one Clip Mockup or
 * one Chapter, shown under it in the Animatic.
 *
 * NOT LOCAL-ONLY, like `chapter`: a comment is a row and touches no
 * disk. Every write goes through the Draft guard in the service.
 */

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

const videoOpt = draftIdOption("video", "video").pipe(
  Options.withDescription("Parent Video id (required).")
);

const bodyOpt = Options.text("body").pipe(
  Options.withDescription("The comment's text. Required.")
);

const clipMockupOpt = entityIdOption("clip-mockup", "clip-mockup").pipe(
  Options.withDescription(
    "Pin the comment to this Clip Mockup id (mutually exclusive with --chapter)."
  ),
  Options.optional
);

const chapterOpt = entityIdOption("chapter", "chapter").pipe(
  Options.withDescription(
    "Pin the comment to this Chapter id (mutually exclusive with --clip-mockup)."
  ),
  Options.optional
);

const idArg = entityIdArg("clip-mockup-comment");
const idArgs = entityIdArg("clip-mockup-comment").pipe(Args.repeated);

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** The Video must exist and be active before its comments are read. */
const requireActiveVideo = (id: string) =>
  Effect.gen(function* () {
    const svc = yield* VideoOperationsService;
    const row = yield* svc
      .getVideoDeepById(id)
      .pipe(Effect.catchTag("NotFoundError", () => notFound("video", id)));
    if (row.archived) {
      return yield* notFound("video", id);
    }
    return row;
  });

/** Exactly one of the two parent flags, as the service's target. */
const resolveTarget = (
  clipMockup: Option.Option<string>,
  chapter: Option.Option<string>
) => {
  if (Option.isSome(clipMockup) && Option.isNone(chapter)) {
    return Effect.succeed<ClipMockupCommentTarget>({
      type: "clip-mockup",
      id: clipMockup.value,
    });
  }
  if (Option.isSome(chapter) && Option.isNone(clipMockup)) {
    return Effect.succeed<ClipMockupCommentTarget>({
      type: "chapter",
      id: chapter.value,
    });
  }
  return parseError(
    "add needs exactly one of --clip-mockup / --chapter",
    "clipMockupComment"
  );
};

// ---------------------------------------------------------------------------
// Verbs
// ---------------------------------------------------------------------------

const listCmd = Command.make(
  "list",
  { video: videoOpt },
  ({ video: videoRef }) =>
    Effect.gen(function* () {
      const video = yield* videoRef;
      const row = yield* requireActiveVideo(video);
      const svc = yield* ClipMockupCommentOperationsService;
      yield* emitNdjson(yield* svc.listClipMockupCommentsByVideoId(row.id));
    })
).pipe(Command.withDescription(detail(LIST_HELP)));

const getCmd = Command.make("get", { ids: idArgs }, ({ ids }) =>
  Effect.gen(function* () {
    const svc = yield* ClipMockupCommentOperationsService;
    yield* emitGet({
      entity: "clipMockupComment",
      ids,
      fetch: (id) =>
        svc
          .getClipMockupCommentById(id)
          .pipe(Effect.catchTag("NotFoundError", () => Effect.succeed(null))),
    });
  })
).pipe(Command.withDescription(detail(GET_HELP)));

const addCmd = Command.make(
  "add",
  {
    clipMockup: clipMockupOpt,
    chapter: chapterOpt,
    body: bodyOpt,
  },
  ({ clipMockup, chapter, body }) =>
    Effect.gen(function* () {
      const target = yield* resolveTarget(clipMockup, chapter);
      const svc = yield* ClipMockupCommentOperationsService;
      yield* emitObject(yield* svc.createClipMockupComment(target, body));
    })
).pipe(Command.withDescription(detail(ADD_HELP)));

const updateCmd = Command.make(
  "update",
  { id: idArg, body: bodyOpt },
  ({ id, body }) =>
    Effect.gen(function* () {
      const svc = yield* ClipMockupCommentOperationsService;
      yield* emitObject(yield* svc.updateClipMockupComment(id, { body }));
    })
).pipe(Command.withDescription(detail(UPDATE_HELP)));

const deleteCmd = Command.make("delete", { id: idArg }, ({ id }) =>
  Effect.gen(function* () {
    const svc = yield* ClipMockupCommentOperationsService;
    yield* emitObject(yield* svc.deleteClipMockupComment(id));
  })
).pipe(Command.withDescription(detail(DELETE_HELP)));

export const clipMockupCommentCommand = Command.make(
  "clip-mockup-comment"
).pipe(
  Command.withDescription(detail(HELP)),
  Command.withSubcommands([listCmd, getCmd, addCmd, updateCmd, deleteCmd])
);
