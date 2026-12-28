import { Args, Command, Options } from "@effect/cli";
import { Effect, Option } from "effect";
import { entityIdOption } from "../entity-id";
import { detail, emitNdjson, emitObject } from "@/cli/helpers";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";

export const CHANGE_REQUEST_HELP = `Change Requests — how a Branch reaches main.

A CHANGE REQUEST asks for a Branch's Commits to land on main. Any Member of
the Course opens one for a Branch (at most one open per Branch); its author
or an Admin may close it unmerged; anyone with Can Merge merges it, their own included,
in one step. Merging is the approval: there are no separate reviews. An
Agent merges only where its Course allows it ('cvm course set
--agents-may-merge on'), and says where a Person approved it.

Merging runs under the Course lock, in one transaction:
  - it is refused while the Branch has uncommitted changes, unresolved
    Conflicts, or an Update from main not yet Committed, or while main has
    moved in a way that conflicts with the Branch (run Update from main on
    the Branch, resolve its Conflicts there, Commit, then merge again);
  - it makes a MERGE COMMIT on main with two parents (main's head, then the
    Branch head) and moves main's head to it, never fast-forwarding;
  - it closes the Branch as merged and deletes its Draft. The Branch, its
    Commits and their Footage stay.
Opening, closing and merging are each recorded in the Edit Log.
In the app, a Change Request's page is
/courses/<course id>/change-requests/<id>.

OUTPUT FIELDS
  id, courseId, branchId, branch
                The Change Request and the Branch it asks to merge.
  title, description
  author        Who opened it.
  state         open | merged | closed.
  mergeCommit   The merge Commit on main, once merged.
  mergedBy, createdAt, closedAt

VERBS
  open --course <courseId> --title <text> [--description <text>]
                               Open one for the Branch named by the global
                               --branch (never main).
  list --course <courseId> [--state open|merged|closed]
                               The Course's Change Requests, newest first
                               (NDJSON).
  get <id>                     One Change Request.
  diff <id>                    The review: the Tree Diff of main's head
                               against the Branch head (always current; a
                               merged one shows what its merge Commit
                               changed), the merged-order preview of Sections,
                               Lessons, Videos and Clips, and any Conflict a
                               merge would meet now.
  merge [--approval-note <text>] <id>
                               Merge it (Can Merge). Prints it, merged. An
                               Agent merges only where the Course's "Agents
                               may merge Change Requests" setting is on, and
                               must pass --approval-note: where a Person with
                               Can Merge approved it.
  close <id>                   Close it unmerged (its author, or an Admin).

EXIT CODES
  3   ChangeRequestRefusedError: for main, an empty title, one already open
      for the Branch, not open, uncommitted changes, unresolved or pending
      Conflicts, nothing to merge, a Conflict with main (its reason and
      conflicts are in the error), or an Agent's merge without
      --approval-note (approval-note-required).
  10  NotAllowedError: no Can Merge for merge, or an Agent on a Course whose
      Agents may not merge; not the author for close.

EXAMPLES
  cvm --branch rework-intro change-request open --course course_123 --title "Rework the intro"
  cvm change-request list --course course_123 --state open
  cvm change-request diff cr_abc
  cvm change-request merge cr_abc
  cvm change-request close cr_abc`;

const courseOpt = entityIdOption("course", "course");

const id = Args.text({ name: "id" }).pipe(
  Args.withDescription("The Change Request's id ('cvm change-request list').")
);

const openCmd = Command.make(
  "open",
  {
    course: courseOpt,
    title: Options.text("title").pipe(
      Options.withDescription("What the Change Request does.")
    ),
    description: Options.text("description").pipe(
      Options.withDescription("Why, and anything a reviewer should know."),
      Options.withDefault("")
    ),
  },
  ({ course, title, description }) =>
    Effect.gen(function* () {
      const svc = yield* BranchOperationsService;
      yield* emitObject(
        yield* svc.openChangeRequest(course, title, description)
      );
    })
).pipe(
  Command.withDescription(
    detail(`Open a Change Request for the Branch named by --branch.

EXAMPLES
  cvm --branch rework-intro change-request open --course course_123 --title "Rework the intro"`)
  )
);

const listCmd = Command.make(
  "list",
  {
    course: courseOpt,
    state: Options.choice("state", ["open", "merged", "closed"]).pipe(
      Options.withDescription("Only Change Requests in this state."),
      Options.optional
    ),
  },
  ({ course, state }) =>
    Effect.gen(function* () {
      const svc = yield* BranchOperationsService;
      yield* emitNdjson(
        yield* svc.listChangeRequests(course, Option.getOrNull(state))
      );
    })
).pipe(
  Command.withDescription(
    detail(`List a Course's Change Requests, newest first (NDJSON).

EXAMPLES
  cvm change-request list --course course_123 --state open`)
  )
);

type ByIdMethod =
  "getChangeRequest" | "diffChangeRequest" | "closeChangeRequest";

const byId = (name: string, help: string, method: ByIdMethod) =>
  Command.make(name, { id }, (input) =>
    Effect.gen(function* () {
      const svc = yield* BranchOperationsService;
      yield* emitObject(yield* svc[method](input.id));
    })
  ).pipe(Command.withDescription(detail(help)));

const mergeCmd = Command.make(
  "merge",
  {
    approvalNote: Options.text("approval-note").pipe(
      Options.withDescription(
        "Where a Person with Can Merge approved it (required of an Agent). Kept on the merge's Edit."
      ),
      Options.optional
    ),
    id,
  },
  ({ approvalNote, id }) =>
    Effect.gen(function* () {
      const svc = yield* BranchOperationsService;
      yield* emitObject(
        yield* svc.mergeChangeRequest(id, Option.getOrNull(approvalNote))
      );
    })
).pipe(
  Command.withDescription(
    detail(`Merge a Change Request into main (Can Merge). See 'cvm change-request
--help' for what it refuses and what it writes.

An Agent merges only on a Course whose "Agents may merge Change Requests"
setting is on (an Admin sets it: 'cvm course set --agents-may-merge on'), only
when its owner holds Can Merge, and only with --approval-note saying where the
approval was given. The note shows in 'cvm edit-log'.

EXAMPLES
  cvm change-request merge cr_abc
  cvm change-request merge --approval-note "Matt: ship it (cookout #cvm 14728)" cr_abc`)
  )
);

export const changeRequestCommand = Command.make("change-request").pipe(
  Command.withDescription(detail(CHANGE_REQUEST_HELP)),
  Command.withSubcommands([
    openCmd,
    listCmd,
    byId(
      "get",
      `Print one Change Request.

EXAMPLES
  cvm change-request get cr_abc`,
      "getChangeRequest"
    ),
    byId(
      "diff",
      `Print the review of a Change Request: changes (the Tree Diff of main's
head against the Branch head, one entry per entity or relation), preview (the
merged order of Sections, Lessons, Videos and Clips, each marked added, moved
or changed) and conflicts (what a merge would meet now; empty when it would
merge cleanly).

EXAMPLES
  cvm change-request diff cr_abc | jq '.changes[] | {entity, change, label}'`,
      "diffChangeRequest"
    ),
    mergeCmd,
    byId(
      "close",
      `Close a Change Request without merging (its author, or an Admin). The
Branch stays open.

EXAMPLES
  cvm change-request close cr_abc`,
      "closeChangeRequest"
    ),
  ])
);
