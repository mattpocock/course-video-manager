import { Args, Command, Options } from "@effect/cli";
import {
  entityIdArg,
  entityIdOption,
  draftIdOption,
  optionalDraftId,
} from "../entity-id";
import { expectedRevOf, expectedRevOption } from "../expected-rev";
import type { ExpectedRev } from "@cvm/core/services/stale-write-guard.server";
import { Effect, Option } from "effect";
import {
  ClipMockupOperationsService,
  type ClipMockupBatchEntry,
  type ClipMockupEdit,
} from "@/services/db-clip-mockup-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import {
  InvalidClipMockupPathError,
  withClipMockupFiles,
  writeClipMockupFile,
} from "@/services/clip-mockup-files";
import {
  detail,
  emitGet,
  emitNdjson,
  emitObject,
  notFound,
  parseError,
  type ParseError,
} from "@/cli/helpers";
import {
  NEEDS_CLIP_MOCKUP_DIRECTORY,
  requireLocalMachine,
} from "@/cli/local-only";
import { resolveClipMockupPlacement } from "./animatic-position";
import { listAnimaticRows } from "./animatic-rows";
import {
  produceFrames,
  readAddEntries,
  readUpdateEntries,
  type FrameSpec,
  type UpdateEntry,
} from "./clip-mockup.batch";
import {
  addFrameSpecs,
  requireDeleteKeepsShortOrder,
  requireMoveKeepsShortOrder,
  shortOrderOf,
  updateFrameSpec,
} from "./clip-mockup.short-guard";
import { captureCmd } from "./clip-mockup.capture";
import {
  requireActiveClipMockup,
  requireActiveVideo,
  resolveDeleteTargets,
  resolveTargetClipMockup,
} from "./clip-mockup.targets";
import { nudgeVoiceJob, withVoiceDuration } from "./clip-mockup.voice";
import {
  HELP,
  ADD_HELP,
  LIST_HELP,
  GET_HELP,
  UPDATE_HELP,
  DELETE_HELP,
} from "./clip-mockup.help";
import { MOVE_HELP } from "./clip-mockup.move.help";

// ---------------------------------------------------------------------------
// Options / Args
// ---------------------------------------------------------------------------

const videoOption = draftIdOption("video", "video").pipe(
  Options.withDescription(
    "The parent Video id whose Animatic to operate on (required)."
  )
);

/**
 * THE ONE INPUT of `add` and `update`: a JSON file of entries, or "-" for
 * STDIN. What an entry holds is in `clip-mockup.batch.ts` and the verbs' help.
 */
const clipMockupsJsonOption = Options.text("clip-mockups-json").pipe(
  Options.withDescription(
    'Path to a JSON array of entries, one per Clip Mockup (see this verb\'s help for their keys); "-" reads STDIN. Paths inside it are relative to the file.'
  )
);

/**
 * The addressing half of `--video`. On 'add' and 'list' the Video is what the
 * verb operates on; on 'update' / 'move' / 'delete' it is only the list the
 * `--at` position is counted in, so it is optional there and refused next to a
 * bare <id>.
 */
const videoAddressOption = draftIdOption("video", "video").pipe(
  Options.withDescription(
    "The parent Video id to count --at positions in (use with --at, instead of a bare <id>)."
  ),
  Options.optional
);

const atOption = Options.integer("at").pipe(
  Options.withDescription(
    "Address the Clip Mockup by its position in the Video's Animatic, counting from 1 (needs --video)."
  ),
  Options.optional
);

const beforeOption = entityIdOption("before", "clip-mockup").pipe(
  Options.withDescription(
    "Place immediately before this Clip Mockup id, in its Chapter (one of --before, --after, --chapter)."
  ),
  Options.optional
);

const afterOption = entityIdOption("after", "clip-mockup").pipe(
  Options.withDescription(
    "Place immediately after this Clip Mockup id, in its Chapter (one of --before, --after, --chapter)."
  ),
  Options.optional
);

const moveChapterOption = entityIdOption("chapter", "chapter").pipe(
  Options.withDescription(
    "Place at the end of this Chapter of the same Video (one of --before, --after, --chapter)."
  ),
  Options.optional
);

const addChapterOption = entityIdOption("chapter", "chapter").pipe(
  Options.withDescription(
    'The Chapter of this Video the batch starts in. Default: the Video\'s last Chapter, or a new "Intro" when it has none.'
  ),
  Options.optional
);

/**
 * Off by default, and that default is a contract: without this flag the stream
 * is byte for byte what it always was. With it, every row gains `type` and
 * `position` and the Chapter rows are interleaved.
 */
const withChaptersOption = Options.boolean("with-chapters").pipe(
  Options.withDescription(
    "Interleave the Video's Chapters into the stream, and add 'type' and 'position' to every row."
  )
);

const optionalIdArg = entityIdArg("clip-mockup").pipe(Args.optional);
/** `get` and `delete`: any number of bare ids, one call. */
const idsArg = entityIdArg("clip-mockup").pipe(Args.repeated);

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/**
 * Clip Mockup frames are on DISK, so every verb here is local-only — including
 * the reads, because `imagePath` is meaningless without the directory it is
 * relative to. Each subcommand yields this FIRST, before its arguments are
 * looked at and before a row is read: on a Remote Box `add` would otherwise
 * scatter frames into whatever checkout happened to be there, invisibly to
 * everything else.
 */
const requireLocalFrameStore = requireLocalMachine(
  "cvm clip-mockup",
  NEEDS_CLIP_MOCKUP_DIRECTORY
);

/** A path escaping the Video's frame directory is bad input, not a missing file. */
const asParseError = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.mapError(
    effect,
    (e): Exclude<E, InvalidClipMockupPathError> | ParseError =>
      e instanceof InvalidClipMockupPathError
        ? parseError(`${e.path}: ${e.message}`, "clipMockup")
        : (e as Exclude<E, InvalidClipMockupPathError>)
  );

/**
 * A Clip Mockup row as every verb here prints it: its files as absolute paths
 * beside the relative ones, and a run time even while its voice is pending.
 */
const present = <
  Row extends {
    readonly imagePath: string;
    readonly audioPath: string | null;
    readonly line: string;
    readonly durationSeconds: number | null;
    readonly voiceStatus: string;
  },
>(
  lineageId: string,
  row: Row
) => withVoiceDuration(withClipMockupFiles(lineageId, row));

/**
 * Find the Clip Mockup each `update` entry is aimed at, from either form of
 * address — the same two `move` and `delete` take, with the same messages.
 *
 * Each Video's list is read ONCE, however many entries count positions in it,
 * and every position is counted in the list as it is BEFORE the batch: the
 * edits change no order, so entry 3 can never shift what entry 4 points at.
 * Two entries that name the same Clip Mockup are refused, because which of
 * them should win is a decision the file has to make, not this command.
 */
const resolveUpdateTargets = (entries: ReadonlyArray<UpdateEntry>) =>
  Effect.gen(function* () {
    const svc = yield* ClipMockupOperationsService;
    const lists = new Map<
      string,
      Effect.Effect.Success<ReturnType<typeof svc.listClipMockupsByVideoId>>
    >();

    const rows: Array<
      | Effect.Effect.Success<ReturnType<typeof requireActiveClipMockup>>
      | Effect.Effect.Success<
          ReturnType<typeof svc.listClipMockupsByVideoId>
        >[number]
    > = [];
    for (const [i, entry] of entries.entries()) {
      const n = i + 1;
      if (entry.target.kind === "id") {
        rows.push(yield* requireActiveClipMockup(entry.target.id));
        continue;
      }
      const { video, at } = entry.target;
      let list = lists.get(video);
      if (list === undefined) {
        const videoRow = yield* requireActiveVideo(video);
        list = yield* svc.listClipMockupsByVideoId(videoRow.id);
        lists.set(video, list);
      }
      const row = at >= 1 ? list[at - 1] : undefined;
      if (row === undefined) {
        return yield* parseError(
          list.length === 0
            ? `entry ${n}: "at" ${at} is out of range: video ${video} has 0 Clip Mockups`
            : `entry ${n}: "at" ${at} is out of range: video ${video} has ${list.length} Clip Mockups, so positions run 1-${list.length}`,
          "clipMockup"
        );
      }
      rows.push(row);
    }

    const firstEntryFor = new Map<string, number>();
    for (const [i, row] of rows.entries()) {
      const earlier = firstEntryFor.get(row.id);
      if (earlier !== undefined) {
        return yield* parseError(
          `entries ${earlier} and ${i + 1} both change Clip Mockup ${row.id}; give each Clip Mockup one entry`,
          "clipMockup"
        );
      }
      firstEntryFor.set(row.id, i + 1);
    }
    return rows;
  });

// ---------------------------------------------------------------------------
// Verbs
// ---------------------------------------------------------------------------

const addCmd = Command.make(
  "add",
  {
    video: videoOption,
    file: clipMockupsJsonOption,
    chapter: addChapterOption,
  },
  ({ video: videoRef, file, chapter }) =>
    Effect.gen(function* () {
      yield* requireLocalFrameStore;
      const video = yield* videoRef;

      // The whole file is checked before anything slow or anything written.
      const entries = yield* readAddEntries(file);

      const row = yield* requireActiveVideo(video);
      const svc = yield* ClipMockupOperationsService;

      const moments = entries.flatMap((e, i) =>
        e.type === "clipMockup" ? [{ ...e, entry: i + 1 }] : []
      );

      // A Short's frames are composed by CVM, and its Animatic has an order:
      // one Camera moment, then Code. Checked before anything is captured.
      const specs = yield* addFrameSpecs(row, moments);

      // Only the frames are made here. The VOICE is not waited for: the rows
      // are written `pending` and one `clip-mockup-voice` Job, run by this
      // machine's Sidecar, voices every line after this command returns.
      const frames = yield* produceFrames(specs);

      // Every frame BEFORE any row: a row whose imagePath points at nothing
      // is the one state an authoring agent cannot see or fix.
      for (const frame of new Set(frames)) {
        yield* asParseError(
          writeClipMockupFile(row.lineageId, frame.filename, frame.content)
        );
      }

      let m = 0;
      const batch = entries.map((entry): ClipMockupBatchEntry => {
        if (entry.type === "chapter") return entry;
        const i = m++;
        return {
          type: "clipMockup",
          line: entry.line,
          imagePath: frames[i]!.filename,
        };
      });

      // The same request queues the rows' voice Job; the Sidecar is only
      // asked to look now.
      const created = yield* svc.createClipMockups(
        row.id,
        batch,
        Option.getOrNull(chapter)
      );
      yield* nudgeVoiceJob(
        created.flatMap((r) => (r.type === "clipMockup" ? [r] : []))
      );
      yield* emitNdjson(
        created.map((r) =>
          r.type === "clipMockup" ? present(row.lineageId, r) : r
        )
      );
    })
).pipe(Command.withDescription(detail(ADD_HELP)));

const listCmd = Command.make(
  "list",
  { video: videoOption, withChapters: withChaptersOption },
  ({ video: videoRef, withChapters }) =>
    Effect.gen(function* () {
      yield* requireLocalFrameStore;
      const video = yield* videoRef;
      const row = yield* requireActiveVideo(video);
      // Two streams, and the bare one gains no extra ROW and no field but the
      // additive `imageFile` / `audioFile`. Every `jq` pipeline in the
      // animatic skill reads it, down to `map(.durationSeconds) | add`.
      if (withChapters) {
        const rows = yield* listAnimaticRows(row.id);
        yield* emitNdjson(
          rows.map((r) =>
            r.type === "clipMockup" ? present(row.lineageId, r) : r
          )
        );
        return;
      }
      const svc = yield* ClipMockupOperationsService;
      const rows = yield* svc.listClipMockupsByVideoId(row.id);
      yield* emitNdjson(rows.map((r) => present(row.lineageId, r)));
    })
).pipe(Command.withDescription(detail(LIST_HELP)));

const getCmd = Command.make("get", { ids: idsArg }, ({ ids }) =>
  Effect.gen(function* () {
    yield* requireLocalFrameStore;
    const videos = yield* VideoOperationsService;
    // A row's files sit under its Video's lineageId. The Video is read, not
    // required active: an archived Video's frames are still on disk.
    const lineageOf = new Map<string, string>();
    const lineage = (videoId: string) =>
      Effect.gen(function* () {
        const known = lineageOf.get(videoId);
        if (known !== undefined) return known;
        const video = yield* videos.getVideoRowById(videoId);
        lineageOf.set(videoId, video.lineageId);
        return video.lineageId;
      });
    yield* emitGet({
      entity: "clipMockup",
      ids,
      fetch: (id) =>
        Effect.gen(function* () {
          const svc = yield* ClipMockupOperationsService;
          const row = yield* svc
            .getClipMockupById(id)
            .pipe(
              Effect.catchTag("NotFoundError", () => Effect.succeed(undefined))
            );
          if (row === undefined || row.archived) return undefined;
          return present(yield* lineage(row.videoId), row);
        }),
    });
  })
).pipe(Command.withDescription(detail(GET_HELP)));

const expectedRevsOf = (
  entries: ReadonlyArray<UpdateEntry>,
  flag: Option.Option<number>
) =>
  Effect.gen(function* () {
    if (Option.isSome(flag) && entries.length !== 1) {
      return yield* parseError(
        `--expected-rev is one Clip Mockup's Rev, so it takes a file of one entry (got ${entries.length}); give each entry its own "expectedRev" instead`,
        "clip-mockup"
      );
    }
    if (Option.isSome(flag) && entries[0]?.expectedRev !== undefined) {
      return yield* parseError(
        'give the Rev once: --expected-rev or the entry\'s "expectedRev", not both',
        "clip-mockup"
      );
    }
    const fallback = yield* expectedRevOf(flag, "clip-mockup");
    return entries.map((entry): ExpectedRev => entry.expectedRev ?? fallback);
  });

const updateCmd = Command.make(
  "update",
  { file: clipMockupsJsonOption, expectedRev: expectedRevOption },
  ({ file, expectedRev }) =>
    Effect.gen(function* () {
      yield* requireLocalFrameStore;

      const entries = yield* readUpdateEntries(file);
      const revs = yield* expectedRevsOf(entries, expectedRev);
      const rows = yield* resolveUpdateTargets(entries);

      // Both halves land under each row's parent Video's lineageId. The rows
      // may come from several Videos: a round of notes is one file.
      const lineageOf = new Map<string, string>();
      // A Short's Clip Mockup ids in order: its positions decide its scenes.
      const shortOrder = new Map<string, ReadonlyArray<string>>();
      const svc = yield* ClipMockupOperationsService;
      for (const row of rows) {
        if (!lineageOf.has(row.videoId)) {
          const parent = yield* requireActiveVideo(row.videoId);
          lineageOf.set(row.videoId, parent.lineageId);
          if (parent.format === "short") {
            shortOrder.set(row.videoId, yield* shortOrderOf(row.videoId));
          }
        }
      }
      const lineage = (i: number) => lineageOf.get(rows[i]!.videoId)!;

      const framed: Array<{ i: number; frame: FrameSpec }> = [];
      for (const [i, e] of entries.entries()) {
        if (e.frame === undefined) continue;
        const frame = yield* updateFrameSpec({
          entry: i + 1,
          clipMockupId: rows[i]!.id,
          source: e.frame,
          shortOrder: shortOrder.get(rows[i]!.videoId),
        });
        framed.push({ i, frame });
      }

      // The line and the picture are independent: an entry that changes one
      // leaves the other exactly as it was. New WORDS are new SPEECH, though:
      // the old voice is dropped in the same write and the row goes back to
      // `pending`, so no row claims a run time for words it no longer says.
      // The new voice is made by the Sidecar, after this command returns.
      const frames = yield* produceFrames(framed.map((f) => f.frame));

      // Frames first, as in 'add': a failure after this leaves an orphan file
      // rather than a row whose picture does not exist.
      for (const [k, { i }] of framed.entries()) {
        yield* asParseError(
          writeClipMockupFile(
            lineage(i),
            frames[k]!.filename,
            frames[k]!.content
          )
        );
      }

      const frameOf = new Map(framed.map((f, k) => [f.i, frames[k]!.filename]));
      // Every entry also re-queues a voice that is not `ready` — one that
      // FAILED, or one still pending whose Job is gone — whatever it changes.
      const edits = rows.map((row, i): ClipMockupEdit => ({
        id: row.id,
        ...(frameOf.has(i) ? { imagePath: frameOf.get(i)! } : {}),
        ...(entries[i]!.line === undefined
          ? {}
          : { say: { line: entries[i]!.line } }),
        requeueVoice: true,
        expectedRev: revs[i] ?? "unchecked",
      }));

      // The same request re-queues every voice left pending.
      const updated = yield* svc.updateClipMockups(edits);
      yield* nudgeVoiceJob(updated);
      yield* emitNdjson(
        updated.map((r) => present(lineageOf.get(r.videoId)!, r))
      );
    })
).pipe(Command.withDescription(detail(UPDATE_HELP)));

const moveCmd = Command.make(
  "move",
  {
    id: optionalIdArg,
    video: videoAddressOption,
    at: atOption,
    before: beforeOption,
    after: afterOption,
    chapter: moveChapterOption,
  },
  ({ id, video: videoRef, at, before, after, chapter }) =>
    Effect.gen(function* () {
      yield* requireLocalFrameStore;
      const video = Option.fromNullable(yield* optionalDraftId(videoRef));
      const row = yield* resolveTargetClipMockup({ id, video, at });
      const placement = yield* resolveClipMockupPlacement({
        videoId: row.videoId,
        before,
        after,
        chapter,
        excludeId: row.id,
      });
      yield* requireMoveKeepsShortOrder(row, placement);
      const svc = yield* ClipMockupOperationsService;
      // Ordering only: no frame is read, written or moved.
      const moved = yield* svc
        .moveClipMockup(row.id, placement)
        .pipe(
          Effect.catchTag("NotFoundError", (e) =>
            notFound("clipMockup", (e.params as { id?: string }).id ?? row.id)
          )
        );
      yield* emitObject(withVoiceDuration(moved));
    })
).pipe(Command.withDescription(detail(MOVE_HELP)));

const deleteCmd = Command.make(
  "delete",
  { ids: idsArg, video: videoAddressOption, at: atOption },
  ({ ids, video: videoRef, at }) =>
    Effect.gen(function* () {
      yield* requireLocalFrameStore;
      const video = Option.fromNullable(yield* optionalDraftId(videoRef));
      const rows = yield* resolveDeleteTargets({ ids, video, at });
      yield* requireDeleteKeepsShortOrder(rows);
      const svc = yield* ClipMockupOperationsService;
      // ONE write for the whole batch, and it answers with the archived rows.
      const archived = (yield* svc
        .archiveClipMockups(rows.map((r) => r.id))
        .pipe(
          Effect.catchTag("NotFoundError", (e) =>
            notFound(
              "clipMockup",
              (e.params as { id?: string }).id ?? rows[0]!.id
            )
          )
        )).map(withVoiceDuration);
      // One Clip Mockup asked for prints one object, as it always did; more
      // print NDJSON, one archived row per line, as `get` does.
      if (ids.length <= 1) {
        yield* emitObject(archived[0]);
      } else {
        yield* emitNdjson(archived);
      }
    })
).pipe(Command.withDescription(detail(DELETE_HELP)));

export const clipMockupCommand = Command.make("clip-mockup").pipe(
  Command.withDescription(detail(HELP)),
  Command.withSubcommands([
    addCmd,
    listCmd,
    getCmd,
    updateCmd,
    moveCmd,
    deleteCmd,
    captureCmd,
  ])
);
