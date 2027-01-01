import { HelpDoc, Options } from "@effect/cli";
import { Effect, Option } from "effect";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import type {
  AmbiguousCommitIdError,
  UnknownDBServiceError,
} from "@/services/db-service-errors";
import { CliOutput } from "./output";
import type { StaleIdExplanation } from "./stale-id";
import {
  NotFoundError,
  notFound,
  notFoundMany,
  parseError,
  type ParseError,
} from "./errors";

/**
 * Shared verb helpers for every noun command. Command handlers should route ALL
 * output through these (never console.log) so output stays swappable/testable.
 */

// ---------------------------------------------------------------------------
// Help text: long-form detail, hidden from parent listings
// ---------------------------------------------------------------------------

/**
 * Wrap a command's long-form help so it renders IN FULL on that command's own
 * `--help`, but does NOT get inlined into parent COMMANDS listings.
 *
 * @effect/cli renders `getSpan(description)` for each entry in a parent's
 * subcommand listing. `getSpan` of a paragraph is the whole paragraph (so a
 * single `p(longText)` floods `cvm --help` with every leaf's full help — ~800
 * lines), but `getSpan` of a `sequence` is empty. Wrapping the prose in a
 * sequence therefore keeps `cvm --help` and every noun's `--help` a compact
 * command index, while the command's OWN `--help` still prints the full text in
 * its DESCRIPTION section. The detail is always one `<noun> <verb> --help` away.
 *
 * One-line summaries for the index live in the parent descriptions' NOUNS /
 * VERBS blocks (ROOT_HELP, COURSE_HELP, …), which are authored by hand.
 */
export const detail = (text: string): HelpDoc.HelpDoc => {
  // Must be a genuine multi-block `Sequence` for getSpan to be empty:
  // `sequence(empty, x)` collapses back to `x`, and getSpan of a lone paragraph
  // is its full text. Splitting the prose into two paragraphs at the first
  // blank line yields a real Sequence (getSpan -> empty) while the command's own
  // `--help` still renders the whole thing, blank line and all.
  const idx = text.indexOf("\n\n");
  return idx === -1
    ? HelpDoc.sequence(HelpDoc.p(text), HelpDoc.p(""))
    : HelpDoc.sequence(
        HelpDoc.p(text.slice(0, idx)),
        HelpDoc.p(text.slice(idx + 2))
      );
};

// ---------------------------------------------------------------------------
// Uniform display name
// ---------------------------------------------------------------------------

/**
 * The single human-readable label of ANY row, regardless of noun.
 *
 * The CVM schema spells its label column differently per table — `name` on
 * courses/versions, `title` on lessons/pitches/videos, `path` on
 * sections — so a flat `list` row exposes whichever raw column it
 * happens to have and an agent that asks for `.name` gets nothing. `tree`
 * already papers over this by synthesising a `name` per level; `displayName`
 * is that same normalisation as a reusable function so flat `list` output can
 * carry a uniform `name` too. Precedence mirrors the tree builders: a real
 * `name`, else a non-empty `title`.
 *
 * Returns null only when a row genuinely has no label-bearing field.
 */
export const displayName = (row: unknown): string | null => {
  const r = (row ?? {}) as Record<string, unknown>;
  const pick = (v: unknown): string | null =>
    typeof v === "string" && v !== "" ? v : null;
  return pick(r.name) ?? pick(r.title) ?? pick(r.path);
};

/** Spread `row` and prepend a normalised `name` (see {@link displayName}). */
export const withName = <T>(row: T): T & { name: string | null } => ({
  name: displayName(row),
  ...row,
});

// ---------------------------------------------------------------------------
// Mutually-exclusive flag guard
// ---------------------------------------------------------------------------

/**
 * Fail with an invalid-input error (exit 3) when two mutually-exclusive flags
 * are BOTH provided. Only the "both" shape is shared across the write verbs;
 * each caller keeps its own "neither" handling (append / standalone / require
 * exactly one all differ), so that stays at the call site.
 */
export const rejectBothFlags = (params: {
  readonly a: unknown;
  readonly b: unknown;
  readonly flags: readonly [string, string];
  readonly entity: string;
}): Effect.Effect<void, ParseError> =>
  params.a !== undefined && params.b !== undefined
    ? Effect.fail(
        parseError(
          `pass at most one of ${params.flags[0]} / ${params.flags[1]}`,
          params.entity
        )
      )
    : Effect.void;

// ---------------------------------------------------------------------------
// Output emitters
// ---------------------------------------------------------------------------

/**
 * Recursively omit the `memory` field from any embedded `repo` relation
 * (drizzle's name for the owning Course row: `section.commit.repo`,
 * `video.lesson.section.commit.repo`, and so on). The hierarchy-walking
 * `get`/`move`/write-echo commands (section, lesson, video) pull all the way
 * up to the course row for its `id`/`name`/`slug`, but the course's free-text
 * `memory` field (authoring notes / style guide) routinely runs 1000+ chars —
 * dwarfing the rest of the payload — and is almost never what a section/
 * lesson/video command's caller wants. `cvm course get <id>` is the direct,
 * deliberate way to read it.
 *
 * `repo` is only ever this one relation name in the schema (confirmed: it
 * appears nowhere else as a key), so stripping by key name alone is safe.
 * Applied by default in `emitObject`/`emitNdjson`/`emitGet`; pass
 * `{ includeMemory: true }` to keep it.
 */
const stripEmbeddedMemory = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stripEmbeddedMemory);
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(obj)) {
      if (
        key === "repo" &&
        v !== null &&
        typeof v === "object" &&
        !Array.isArray(v) &&
        "memory" in (v as Record<string, unknown>)
      ) {
        const { memory: _memory, ...rest } = v as Record<string, unknown>;
        out[key] = rest;
      } else {
        out[key] = stripEmbeddedMemory(v);
      }
    }
    return out;
  }
  return value;
};

/** Shared opt-in for the emit helpers below. */
export interface EmitOptions {
  /** Keep an embedded course `repo.memory` blob instead of stripping it. */
  readonly includeMemory?: boolean;
}

/**
 * Emit a SINGLE object (the `get <id>` of one id, version/tree-less reads).
 * Pretty-printed JSON + trailing newline to STDOUT.
 */
export const emitObject = (
  value: unknown,
  opts?: EmitOptions
): Effect.Effect<void, never, CliOutput> =>
  Effect.flatMap(CliOutput, (out) =>
    out.stdout(
      JSON.stringify(
        opts?.includeMemory ? value : stripEmbeddedMemory(value),
        null,
        2
      ) + "\n"
    )
  );

/**
 * Emit a LIST as NDJSON — one COMPACT object per line to STDOUT.
 * Empty input prints nothing (exit stays 0). Use for `list` and multi-id `get`.
 */
export const emitNdjson = (
  values: Iterable<unknown>,
  opts?: EmitOptions
): Effect.Effect<void, never, CliOutput> =>
  Effect.flatMap(CliOutput, (out) =>
    Effect.forEach(
      Array.from(values),
      (value) =>
        out.stdout(
          JSON.stringify(
            opts?.includeMemory ? value : stripEmbeddedMemory(value)
          ) + "\n"
        ),
      { discard: true }
    )
  );

/**
 * Write a plain informational line to STDERR without affecting the exit code
 * or STDOUT's purity — for notices like search's truncation marker. Not an
 * error: nothing here should ever change EXIT_CODES in ./render.ts.
 */
export const note = (text: string): Effect.Effect<void, never, CliOutput> =>
  Effect.flatMap(CliOutput, (out) => out.stderr(text + "\n"));

/**
 * Shared `--full` flag: one name for "don't trim this response" everywhere.
 * - On `list` verbs that default to a compact projection (learning-goal,
 *   section): emit the complete row instead.
 * - On `get` verbs that walk up to the owning Course for its identity
 *   (section, lesson, video): keep the Course's `memory` field instead of
 *   the default strip (see {@link stripEmbeddedMemory} above). `cvm course
 *   get <id>` is the direct way to read `memory` without this flag.
 */
export const fullOption = Options.boolean("full").pipe(
  Options.withDescription(
    "Emit the complete, untrimmed record: the full list projection, and/or " +
      "the owning course's `memory` field on a get that would otherwise strip it."
  )
);

// ---------------------------------------------------------------------------
// Variadic `get` with multi-id partial-failure handling
// ---------------------------------------------------------------------------

/**
 * Implements the `get <id...>` contract end-to-end:
 *   - Single id, found            -> one pretty object on STDOUT, exit 0.
 *   - Single id, missing          -> fail NotFoundError -> stderr + exit 2.
 *   - Multiple ids                -> NDJSON of FOUND objects on STDOUT;
 *                                    if any missing, FAIL notFoundMany AFTER
 *                                    emitting found -> missing ids on stderr,
 *                                    exit 2. STDOUT stays pure.
 *
 * `fetch` MUST return the row, or null/undefined when the id does not exist
 * (the CLI owns not-found detection — never throw a domain NotFoundError for an
 * absent row). A genuine DB failure should be left to propagate as its own
 * error (it will render as DatabaseError, exit 4).
 *
 * @example
 * Command.make("get", { ids }, ({ ids }) =>
 *   emitGet({
 *     entity: "video",
 *     ids,
 *     fetch: (id) =>
 *       Effect.flatMap(VideoOperationsService, (svc) => svc.getVideoById(id)),
 *   })
 * )
 */
export const emitGet = <A, E, R, R2 = never>(params: {
  readonly entity: string;
  readonly ids: ReadonlyArray<string>;
  readonly fetch: (id: string) => Effect.Effect<A | null | undefined, E, R>;
  readonly includeMemory?: boolean;
  /**
   * Say why a missing id is missing, when there is more to say than "absent"
   * — e.g. {@link explainStaleId} for ids from a Commit. Its
   * message and `currentId` ride along on the NotFoundError.
   */
  readonly explainMissing?: (
    id: string
  ) => Effect.Effect<StaleIdExplanation | undefined, never, R2>;
}): Effect.Effect<void, E | NotFoundError, R | R2 | CliOutput> =>
  Effect.gen(function* () {
    const { entity, ids, includeMemory, explainMissing } = params;
    const rows = yield* Effect.all(
      ids.map((id) =>
        params
          .fetch(id)
          .pipe(Effect.map((row) => ({ id, row: row ?? undefined })))
      ),
      { concurrency: "unbounded" }
    );

    const found = rows.filter((r) => r.row !== undefined);
    const missing = rows.filter((r) => r.row === undefined).map((r) => r.id);

    const explained = explainMissing
      ? yield* Effect.all(
          missing.map((id) =>
            explainMissing(id).pipe(Effect.map((why) => ({ id, why })))
          ),
          { concurrency: "unbounded" }
        )
      : [];
    const stale = explained.flatMap(({ id, why }) =>
      why === undefined ? [] : [{ id, ...why }]
    );

    if (ids.length === 1) {
      if (found.length === 1) {
        yield* emitObject(found[0]!.row, { includeMemory });
        return;
      }
      const why = stale[0];
      return yield* why === undefined
        ? notFound(entity, ids[0]!)
        : new NotFoundError({
            entity,
            id: ids[0]!,
            message: why.message,
            currentId: why.currentId,
          });
    }

    yield* emitNdjson(
      found.map((r) => r.row),
      { includeMemory }
    );
    if (missing.length > 0) {
      return yield* stale.length === 0
        ? notFoundMany(entity, missing)
        : new NotFoundError({
            entity,
            ids: missing,
            message: stale.map((s) => s.message).join("; "),
            currentIds: Object.fromEntries(
              stale.map((s) => [s.id, s.currentId])
            ),
          });
    }
  });

// ---------------------------------------------------------------------------
// Draft-or-Commit resolution (the Draft by default, --commit to pin)
// ---------------------------------------------------------------------------

/**
 * Resolve the id of the tree a structure read walks: the Draft or a Commit.
 *
 * - `commit` omitted / None  -> the `--branch` Branch's Draft, or main's
 *   head Commit without `--branch` (main has no Draft). Neither ->
 *   NotFoundError("draft", courseId), exit 2.
 * - `commit` provided        -> validated against the db: a full id, or a
 *   Commit's short id or any longer unique prefix (`resolveCommitRef`);
 *   unknown -> NotFoundError("commit", id), exit 2; a prefix more than one
 *   Commit starts with -> AmbiguousCommitIdError, exit 3. The Draft's own
 *   full id is accepted too.
 *
 * `commit` is typed to accept the Option produced by
 * `Options.optional` as well as a plain string / undefined, so it drops
 * straight in from an @effect/cli `--commit` option.
 */
export const resolveCommitId = (
  commitOps: CommitOperationsService,
  ref: string
) =>
  commitOps.getDraftOrCommitById(ref).pipe(
    Effect.map((row) => row.id),
    Effect.catchTag("NotFoundError", () => commitOps.resolveCommitRef(ref))
  );

export const resolveDraftOrCommitId = (opts: {
  readonly courseId: string;
  readonly commit?: Option.Option<string> | string | undefined;
}): Effect.Effect<
  string,
  NotFoundError | AmbiguousCommitIdError | UnknownDBServiceError,
  CommitOperationsService
> =>
  Effect.gen(function* () {
    const commitOps = yield* CommitOperationsService;
    const pinned =
      opts.commit === undefined
        ? undefined
        : typeof opts.commit === "string"
          ? opts.commit
          : Option.getOrUndefined(opts.commit);

    if (pinned !== undefined) {
      return yield* resolveCommitId(commitOps, pinned).pipe(
        Effect.catchTag("NotFoundError", () => notFound("commit", pinned))
      );
    }

    const tree = yield* commitOps.getTree(opts.courseId);
    if (tree === undefined) {
      return yield* notFound("draft", opts.courseId);
    }
    return tree.id;
  });

// ---------------------------------------------------------------------------
// Re-exports so noun files have ONE import site for errors.
// ---------------------------------------------------------------------------

export {
  NotFoundError,
  notFound,
  notFoundMany,
  parseError,
  dbError,
} from "./errors";
export type { CliError, ParseError } from "./errors";
export { CliOutput } from "./output";
