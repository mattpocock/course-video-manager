import { Command, Options } from "@effect/cli";
import { Effect, Option } from "effect";
import { EDIT_ACTIONS } from "@cvm/core/db/schema-edit";
import { EditLogService } from "@cvm/core/services/edit-log.server";
import { toDate } from "@/packages/clock";
import { detail, emitNdjson, parseError } from "@/cli/helpers";

export const EDIT_LOG_HELP = `List the Edit Log: who changed what, when. NDJSON, newest first.

An Edit is one write, appended in the same transaction as the write itself,
and never changed or deleted. Every Draft write to a Section, Lesson, Video,
Clip, Chapter, Learning Goal, Clip Mockup, Overlay, Clip Web Link or Posting
Queue entry records one, as do Commit, Revert and Publish, and each Course
Membership change ('cvm course member': a grant or a revoke, named by the
Person's id). A failed or refused write records none. Commits made before the Edit Log are backfilled as one 'commit'
Edit each, attributed to matt.

An entity with a Lineage is named by it, so --lineage follows one Video (or
Section, Lesson, Clip, ...) across Commits. Overlays, Clip Web Links and
Posting Queue entries have no Lineage and are named by their own id; a Commit
by its id.

FILTERS (all optional, combined with AND)
  --course <id>      Only Edits to this Course.
  --user <name|id>   Only Edits made by this User (e.g. 'matt/legacy').
  --lineage <id>     Only Edits to the entity with this Lineage (or id).
  --action <action>  ${EDIT_ACTIONS.join(" | ")}
  --since <time>     Only Edits at or after this ISO time.
  --until <time>     Only Edits at or before this ISO time.
  --limit <n>        At most n Edits (default 1000).

OUTPUT FIELDS (one JSON object per line)
  id          The Edit's id.
  at          When it was made (ISO).
  user        The Acting User's name.
  courseId    The Course it touched; null for none (e.g. a standalone Video).
  branch      The Branch it landed on ("main" unless written with --branch).
  kind        section | lesson | video | clip | chapter | learning-goal |
              clip-mockup | overlay | clip-web-link | posting-queue-entry |
              commit | course-member
  lineage     The entity's Lineage, or its id for a kind with none.
  action      What was done (see --action).
  commitId    The Commit a commit, revert or publish made or named.
  jobId       The Job that made it, when one did (reserved).
  note        Why it was allowed, when it needed a reason: an Agent's
              approval note on a Change Request merge. null otherwise.
  backfilled  true for an Edit written by the migration, not at write time.

EXAMPLES
  cvm edit-log --course <id> --since 2026-12-01
  cvm edit-log --lineage <video lineage> | jq -c '{at, user, action}'
  cvm edit-log --user matt/legacy --action commit`;

const text = (name: string, description: string) =>
  Options.text(name).pipe(
    Options.withDescription(description),
    Options.optional
  );

const options = {
  course: text("course", "Only Edits to this Course."),
  user: text("user", "Only Edits by this User (name or id)."),
  lineage: text("lineage", "Only Edits to this Lineage (or id)."),
  action: Options.choice("action", EDIT_ACTIONS).pipe(
    Options.withDescription("Only Edits with this action."),
    Options.optional
  ),
  since: text("since", "Only Edits at or after this ISO time."),
  until: text("until", "Only Edits at or before this ISO time."),
  limit: Options.integer("limit").pipe(
    Options.withDescription("At most this many Edits."),
    Options.withDefault(1000)
  ),
};

const isoTime = (flag: string, value: Option.Option<string>) =>
  Option.match(value, {
    onNone: () => Effect.succeed(undefined),
    onSome: (raw) =>
      Number.isNaN(toDate(raw).getTime())
        ? Effect.fail(
            parseError(`--${flag} must be an ISO time, got '${raw}'`, "edit")
          )
        : Effect.succeed(toDate(raw).toISOString()),
  });

export const editLogCommand = Command.make("edit-log", options, (input) =>
  Effect.gen(function* () {
    const since = yield* isoTime("since", input.since);
    const until = yield* isoTime("until", input.until);
    const edits = yield* Effect.flatMap(EditLogService, (log) =>
      log.listEdits({
        course: Option.getOrUndefined(input.course),
        user: Option.getOrUndefined(input.user),
        lineage: Option.getOrUndefined(input.lineage),
        action: Option.getOrUndefined(input.action),
        since,
        until,
        limit: input.limit,
      })
    );
    yield* emitNdjson(edits);
  })
).pipe(Command.withDescription(detail(EDIT_LOG_HELP)));
