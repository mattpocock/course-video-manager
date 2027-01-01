import { Args, Command, Options } from "@effect/cli";
import { Effect, Option } from "effect";
import { entityIdOption } from "../entity-id";
import { parseError } from "../errors";
import { detail, emitNdjson, emitObject } from "@/cli/helpers";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";

export const CONFLICT_HELP = `Conflicts — what an Update from main could not merge on a Branch.

'cvm branch update' writes every clean change into the Branch's Draft and
keeps each overlap as a CONFLICT, resolved on the Branch, never on main. Until
it is resolved the Draft holds the Branch's side ("ours"). A Commit on the
Branch is refused while any Conflict is unresolved; the Commit after the last
resolution is the Merge Commit (two parents) and moves the Merge Base.
In the app, the Conflicts view is /courses/<course id>/conflicts?branch=<name>.

The Merge is stricter than git. Each Conflict has a RULE:
  field      the same field changed on both sides
  text       a text field both sides changed, in overlapping lines
  move       both sides moved the entity, to different places
  neighbour  one side inserted next to this entity, which the other side
             moved (field "position") or archived (field "archived")
  gap        both sides inserted into the same gap between siblings, or at
             the same order key: reported on main's entity, held out of the
             Draft until resolved
  archive    one side archived the entity, the other changed it
  parent     a row inside an entity the other side archived
  end        a relation to an entity the other side archived
  cycle      dependencies that form a loop only when combined (the loop is
             its lineageId)

OUTPUT FIELDS
  id            Conflict id.
  rule          One of the rules above.
  kind          The entity or relation kind (lesson, video, learningGoal,
                learningGoalDependency...).
  lineageId     The entity's Lineage; "a -> b" for a relation, the loop for a
                cycle.
  label         The entity's title.
  field         The field, or "position", "archived", "parent", "end",
                "dependencies".
  base, ours, theirs
                JSON. A field's value; a position [parent Lineage, order]
                (null where that side lacks the entity); "live" / "archived" /
                "changed"; "present"; or a loop's edges each side holds.
  merging       main's head Commit, the one being merged in.
  resolution    null, "ours", "theirs" or "edited".
  resolvedValue The value written ("edited"), or the side's value.
  resolvedBy, resolvedAt
                Who resolved it, and when.

VERBS
  list --course <courseId> --branch <name>
                               The Branch's Conflicts from its Update from
                               main not yet Committed (NDJSON).
  resolve --course <courseId> --branch <name> (--take ours|theirs | --value <json>) <id>
                               Resolve one.

EXIT CODES
  3   ConflictRefusedError: on main, no such Conflict on the Branch's pending
      merge, already resolved, a --value it can't take, or a result that would
      close a dependency loop or share an order key. UnresolvedConflictsError:
      'cvm course commit' on a Branch with unresolved Conflicts.
  10  NotAllowedError: not allowed on that Branch.

EXAMPLES
  cvm branch update --course course_123 --branch rework-intro
  cvm conflict list --course course_123 --branch rework-intro
  cvm conflict resolve --course course_123 --branch rework-intro --take theirs cf_abc
  cvm conflict resolve --course course_123 --branch rework-intro --value '"New title"' cf_abc
  cvm course commit --branch rework-intro --message "Update from main" course_123`;

const LIST_HELP = `List a Branch's Conflicts from its Update from main not yet Committed,
resolved ones included, oldest first (NDJSON).

EXAMPLES
  cvm conflict list --course course_123 --branch rework-intro`;

const RESOLVE_HELP = `Resolve one Conflict on the Branch's Draft.

  --take ours    Keep the Branch's side, which the Draft already holds.
  --take theirs  Take main's side: its value, its position, its archive (or
                 the entity it kept), the relation as main has it, or main's
                 edges of a loop.
  --value <json> Write a value of your own: any JSON for a "field" or "text"
                 Conflict; [parent Lineage, order] for a position ("move",
                 "gap", "neighbour" on "position"). Other rules take a side.

The write goes through the Draft guard, and the resolution and every entity it
changes are recorded in the Edit Log. Refused (exit 3) if the result would
close a dependency loop (named) or put two Sections or Lessons at one order
key. Prints the resolved Conflict.

EXAMPLES
  cvm conflict resolve --course course_123 --branch rework-intro --take theirs cf_abc
  cvm conflict resolve --course course_123 --branch rework-intro --value '["sec_lineage", "a5"]' cf_abc`;

const courseOpt = entityIdOption("course", "course");

const listCmd = Command.make("list", { course: courseOpt }, ({ course }) =>
  Effect.gen(function* () {
    const svc = yield* BranchOperationsService;
    yield* emitNdjson(yield* svc.listConflicts(course));
  })
).pipe(Command.withDescription(detail(LIST_HELP)));

const take = Options.choice("take", ["ours", "theirs"]).pipe(
  Options.withDescription("Take the Branch's side (ours) or main's (theirs)."),
  Options.optional
);

const value = Options.text("value").pipe(
  Options.withDescription("A value of your own, as JSON."),
  Options.optional
);

const id = Args.text({ name: "id" }).pipe(
  Args.withDescription("The Conflict's id ('cvm conflict list').")
);

const choiceOf = (
  taken: Option.Option<"ours" | "theirs">,
  given: Option.Option<string>
) =>
  Effect.gen(function* () {
    if (Option.isSome(taken) === Option.isSome(given)) {
      return yield* parseError(
        "pass exactly one of --take ours|theirs / --value <json>",
        "conflict"
      );
    }
    if (Option.isSome(taken)) return { take: taken.value };
    const text = Option.getOrElse(given, () => "");
    return yield* Effect.try({
      try: (): { value: unknown } => ({ value: JSON.parse(text) }),
      catch: () => parseError(`--value is not JSON: ${text}`, "conflict"),
    });
  });

const resolveCmd = Command.make(
  "resolve",
  { course: courseOpt, take, value, id },
  (input) =>
    Effect.gen(function* () {
      const choice = yield* choiceOf(input.take, input.value);
      const svc = yield* BranchOperationsService;
      yield* emitObject(
        yield* svc.resolveConflict(input.course, input.id, choice)
      );
    })
).pipe(Command.withDescription(detail(RESOLVE_HELP)));

export const conflictCommand = Command.make("conflict").pipe(
  Command.withDescription(detail(CONFLICT_HELP)),
  Command.withSubcommands([listCmd, resolveCmd])
);
