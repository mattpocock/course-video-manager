import { Args, Command, Options } from "@effect/cli";
import { Effect } from "effect";
import { entityIdOption } from "../entity-id";
import { detail, emitGet, emitNdjson, emitObject } from "@/cli/helpers";
import {
  BranchOperationsService,
  type BranchView,
} from "@cvm/core/services/db-branch-operations.server";

export const BRANCH_HELP = `Branches — a Course's lines of Commits, each with its own Draft.

A Branch has a name, an owner, a state, a Draft and a head Commit: its newest
Commit, which every Commit made on it moves forward. Every Course has one MAIN
BRANCH, named "main": open forever, owned by nobody, with the Course's newest
Commit as its head ('cvm commit list' marks it isHead). A Course never
Committed has an empty main (head null).

'cvm branch create' starts a Branch from main's head: its Draft is a copy of
that Commit, every row keeping its Lineage, and its Merge Base is that Commit.
The person who creates it owns it. Its owner, its BRANCH EDITORS and Admins
edit it; its owner and Admins delete it and manage its Branch Editors.

WRITING TO A BRANCH. Any verb takes the global --branch <name>, on every
invocation (it is never remembered): writes go to that Branch's Draft, reads
read it, and 'cvm course commit --branch <name>' Commits it and moves ITS head,
not main's. Without --branch, reads read main and writes land where they did
before Branches. An id read from main is redirected to the row of the same
Lineage on the Branch, with a note on stderr naming both; a row with no such
Lineage there is refused. Every write prints "branch: <name>" on stderr.

A Branch is never deleted: closing one ("merged" or "deleted") keeps its name,
owner and history; 'cvm branch delete' drops its Draft and leaves Footage and
files alone. A closed Branch takes no writes. A name is unique among a
Course's open Branches, and "main" is reserved.

OUTPUT FIELDS
  id          Branch id.
  courseId    id of the owning Course.
  name        The Branch's name ("main" for the Main Branch).
  owner       The User who owns it; null for main.
  state       "open" | "merged" | "deleted".
  head        The head Commit as { id, name }, or null while it has none.
  mergeBase   The Commit it forked from or last merged in; null for main.
  createdAt   When the Branch was made.
  closedAt    When it was merged or deleted; null while open.

VERBS
  list --course <courseId>     The Course's Branches, main first (NDJSON).
  get <id...>                  One or more Branches by id.
  create --course <courseId> <name>
                               Start a Branch from main's head.
  delete --course <courseId> <name>
                               Close an open Branch as "deleted".
  rename --course <courseId> <name> <new-name>
                               Rename an open Branch.
  editor add|remove --course <courseId> --person <name> <branch>
                               Grant or take back Branch Editor.
  status --course <courseId> [--branch <name>]
                               Uncommitted changes, Commits ahead of main,
                               and whether main has moved.
  diff --course <courseId> [--branch <name>]
                               The Branch's head against main's, per entity
                               (NDJSON).
  update --course <courseId> --branch <name>
                               Update from main: merge main's head into the
                               Branch as a Merge Commit, or store its
                               Conflicts ('cvm conflict').

EXIT CODES
  3   BranchRefusedError: no open Branch of that name, a closed one, a taken,
      reserved or malformed name, main (never deleted or renamed), or a 'branch
      delete' while one of its Videos is recording. Lists the open
      Branches. OffTargetBranchError: a row with no Lineage on the Branch.
      BranchUpdateRefusedError: 'branch update' on main, with main unmoved,
      with uncommitted changes, or while earlier Conflicts wait (listed).
  10  NotAllowedError: not allowed on that Branch.

EXAMPLES
  cvm branch list --course course_123
  cvm branch list --course course_123 | jq -r 'select(.name == "main").head.id'
  cvm branch get br_abc
  cvm branch create --course course_123 rework-intro
  cvm --branch rework-intro video update --title "New title" vid_abc
  cvm course commit --branch rework-intro --message "Rework intro" course_123
  cvm branch editor add --course course_123 --person ada rework-intro
  cvm branch status --course course_123 --branch rework-intro
  cvm branch diff --course course_123 --branch rework-intro
  cvm branch update --course course_123 --branch rework-intro
  cvm branch rename --course course_123 rework-intro tighten-intro
  cvm branch delete --course course_123 rework-intro`;

const CREATE_HELP = `Start a Branch of a Course from main's head Commit.

Its Draft is a copy of that Commit (every row keeps its Lineage), its head
and Merge Base are that Commit, and you own it. A Course never Committed gets
a Branch with an empty Draft. Any Member of the Course may create one.

EXAMPLES
  cvm branch create --course course_123 rework-intro`;

const DELETE_HELP = `Close an open Branch as "deleted".

Its Draft is deleted; the Branch row, its Commits and its history stay, and
Footage and files are never touched. Its owner or an Admin may delete it;
main is never deleted.

EXAMPLES
  cvm branch delete --course course_123 rework-intro`;

const RENAME_HELP = `Rename an open Branch. Only the name changes: its Commits, Draft,
Change Request, Branch Editors and Edit Log keep their place, all held by the
Branch's id. Its owner or an Admin may rename it; main is never renamed, and
"main" is reserved. The new name follows the same rules as 'branch create':
unique among the Course's open Branches (a closed Branch's name is free).
Records an Edit (action "update"). Edits made before keep the name they were
made under. Pass the new name to --branch from then on.

EXAMPLES
  cvm branch rename --course course_123 rework-intro tighten-intro`;

const EDITOR_HELP = `Grant or take back Branch Editor on a Branch.

A Branch Editor edits and Commits the Branch as its owner does. Its owner or
an Admin manages them. Prints the Branch's Editors after the change.

EXAMPLES
  cvm branch editor add --course course_123 --person ada rework-intro
  cvm branch editor remove --course course_123 --person ada rework-intro`;

const LIST_HELP = `List a Course's Branches: main first, then open Branches, then closed
ones, each by name.

Requires --course <courseId>. Output is NDJSON (one Branch per line).

EXAMPLES
  cvm branch list --course course_123`;

const GET_HELP = `Fetch one or more Branches by id (variadic, ids only).

One id => one pretty JSON object; several => NDJSON of the found Branches,
with any missing ids reported on stderr and exit code 2.

EXAMPLES
  cvm branch get br_abc`;

const TREE_DIFF_FIELDS = `Each change names one entity, matched across the two trees by Lineage:
  entity      "section" | "lesson" | "video" | "learningGoal" | "clip" |
              "chapter" | "clipMockup" | "thumbnail".
  lineageId   Its Lineage.
  id          Its row id in the newer tree (the older one, if archived).
  label       Its title, name or line, cut to 60 characters.
  change      "added" | "archived" | "moved" | "changed". A restored row is
              "added". Inside an added or archived entity, its own rows are
              part of that one change.
  how         On "moved": "parent" (another Section, Lesson or Video) or
              "order" (among the same siblings).
  from, to    On "moved": the parent's Lineage before and after.
  fields      On "changed": the names of the fields that differ. Rows with no
              Lineage are one field of their owner: a Clip's "layers",
              "overlays", "transcriptWords", "webLinks" and
              "agentSessionEntries", a Video's "clipMockupComments".
or one relation, by its Lineage pair:
  relation    "learningGoalDependency" | "chapterLearningGoal".
  change      "added" | "removed".
  from, to    The dependent (or the Chapter) and the prerequisite (or the
              Learning Goal).`;

const STATUS_HELP = `Where a Branch stands: what to do next.

Reads the Branch named by the global --branch (main without it). Prints one
JSON object.

OUTPUT FIELDS
  branchId, courseId, name
  head                The Branch's head Commit id (null: never Committed).
  mergeBase           The Commit it forked from or last merged in.
  mainHead            main's head Commit id.
  uncommittedChanges  How many entities and relations differ between the
                      Branch's Draft and its head: an edit undone stops
                      counting.
  commitsAhead        Commits on the Branch that main does not have.
  mainMoved           true when main's head is no longer the Merge Base.
  uncommitted         Those changes, as 'cvm branch diff' prints them.

${TREE_DIFF_FIELDS}

EXAMPLES
  cvm branch status --course course_123 --branch rework-intro
  cvm branch status --course course_123 --branch rework-intro | jq .uncommittedChanges`;

const DIFF_HELP = `The Tree Diff of a Branch: every change from main's head Commit to the
Branch's head Commit, one per line (NDJSON). Commit first: the Draft's
uncommitted changes are not in it ('cvm branch status' lists those).

Reads the Branch named by the global --branch (main without it, which prints
nothing).

${TREE_DIFF_FIELDS}

EXAMPLES
  cvm branch diff --course course_123 --branch rework-intro
  cvm branch diff --course course_123 --branch rework-intro | jq -c 'select(.change == "changed")'`;

const UPDATE_HELP = `Update from main: bring main's new Commits into a Branch.

A MERGE, three-way: for each entity, matched by Lineage, the Merge compares
the Branch's head and main's head with their MERGE BASE (the Commit the Branch
forked from or last updated to), field by field. A change on one side applies.
A move (another parent or a new place among siblings) and an edit of the same
entity both apply. Text fields both sides changed merge line by line. Rows
with no Lineage (a Clip's Layers, Transcript Words...) are one field of their
owner. Each changed entity is recorded in the Edit Log.

Clean: the result is written into the Branch's Draft and Committed as a MERGE
COMMIT with two parents: the Branch's head, then main's head. The Merge Base
becomes main's head.

With CONFLICTS (stricter than git; 'cvm conflict --help' lists the rules):
every clean change is written into the Draft, which keeps the Branch's side
("ours") of each Conflict, and the Conflicts are stored on the Branch. No
Commit is made yet. Resolve each ('cvm conflict resolve'); until then a
Commit on the Branch is refused. The Commit after the last resolution is the
Merge Commit, with main's head as its second parent, and moves the Merge Base.

Refused, with nothing written (exit 3, BranchUpdateRefusedError):
  - on main (name the Branch with the global --branch);
  - when main has not moved since the Merge Base ("up-to-date");
  - while the Branch has uncommitted changes: Commit them first;
  - while an earlier update's Conflicts wait ("pending-merge"): resolve them
    and Commit first.

OUTPUT FIELDS
  branch      The Branch updated.
  commit      The Merge Commit: { id, name, parents: [Branch head, main head] };
              null while Conflicts wait.
  mergeBase   The Merge Base: main's head when clean, unchanged otherwise.
  merging     main's head Commit, the one merged in.
  changes     How many entities and relations the Merge wrote to the Draft.
  conflicts   The Conflicts stored (as 'cvm conflict list' prints them).

EXAMPLES
  cvm branch update --course course_123 --branch rework-intro`;

const courseOpt = entityIdOption("course", "course");

export const toBranchJson = (branch: BranchView) => ({
  id: branch.id,
  courseId: branch.courseId,
  name: branch.name,
  owner: branch.owner,
  state: branch.state,
  head: branch.head,
  mergeBase: branch.mergeBase,
  createdAt: branch.createdAt,
  closedAt: branch.closedAt,
});

const listCmd = Command.make("list", { course: courseOpt }, ({ course }) =>
  Effect.gen(function* () {
    const branches = yield* Effect.flatMap(BranchOperationsService, (svc) =>
      svc.listBranches(course)
    );
    yield* emitNdjson(branches.map(toBranchJson));
  })
).pipe(Command.withDescription(detail(LIST_HELP)));

const ids = Args.text({ name: "id" }).pipe(Args.repeated);

const getCmd = Command.make("get", { ids }, ({ ids }) =>
  emitGet({
    entity: "branch",
    ids,
    fetch: (id) =>
      Effect.flatMap(BranchOperationsService, (svc) => svc.getBranch(id)).pipe(
        Effect.catchTag("NotFoundError", () => Effect.succeed(undefined)),
        Effect.map((branch) =>
          branch === undefined ? undefined : toBranchJson(branch)
        )
      ),
  })
).pipe(Command.withDescription(detail(GET_HELP)));

const name = Args.text({ name: "name" }).pipe(
  Args.withDescription("The Branch's name.")
);

const createCmd = Command.make(
  "create",
  { course: courseOpt, name },
  ({ course, name }) =>
    Effect.gen(function* () {
      const svc = yield* BranchOperationsService;
      yield* emitObject(toBranchJson(yield* svc.createBranch(course, name)));
    })
).pipe(Command.withDescription(detail(CREATE_HELP)));

const deleteCmd = Command.make(
  "delete",
  { course: courseOpt, name },
  ({ course, name }) =>
    Effect.gen(function* () {
      const svc = yield* BranchOperationsService;
      yield* emitObject(toBranchJson(yield* svc.deleteBranch(course, name)));
    })
).pipe(Command.withDescription(detail(DELETE_HELP)));

const newName = Args.text({ name: "new-name" }).pipe(
  Args.withDescription("The Branch's new name.")
);

const renameCmd = Command.make(
  "rename",
  { course: courseOpt, name, newName },
  ({ course, name, newName }) =>
    Effect.gen(function* () {
      const svc = yield* BranchOperationsService;
      yield* emitObject(
        toBranchJson(yield* svc.renameBranch(course, name, newName))
      );
    })
).pipe(Command.withDescription(detail(RENAME_HELP)));

const person = Options.text("person").pipe(
  Options.withDescription("The Person, by name or id.")
);

const editorCmd = (verb: "add" | "remove") =>
  Command.make(
    verb,
    { course: courseOpt, person, name },
    ({ course, person, name }) =>
      Effect.gen(function* () {
        const svc = yield* BranchOperationsService;
        yield* emitObject(
          yield* verb === "add"
            ? svc.addBranchEditor(course, name, person)
            : svc.removeBranchEditor(course, name, person)
        );
      })
  ).pipe(Command.withDescription(detail(EDITOR_HELP)));

const editorGroup = Command.make("editor").pipe(
  Command.withDescription(detail(EDITOR_HELP)),
  Command.withSubcommands([editorCmd("add"), editorCmd("remove")])
);

const statusCmd = Command.make("status", { course: courseOpt }, ({ course }) =>
  Effect.gen(function* () {
    const svc = yield* BranchOperationsService;
    yield* emitObject(yield* svc.getBranchStatus(course));
  })
).pipe(Command.withDescription(detail(STATUS_HELP)));

const diffCmd = Command.make("diff", { course: courseOpt }, ({ course }) =>
  Effect.gen(function* () {
    const svc = yield* BranchOperationsService;
    yield* emitNdjson(yield* svc.getBranchDiff(course));
  })
).pipe(Command.withDescription(detail(DIFF_HELP)));

const updateCmd = Command.make("update", { course: courseOpt }, ({ course }) =>
  Effect.gen(function* () {
    const svc = yield* BranchOperationsService;
    yield* emitObject(yield* svc.updateFromMain(course));
  })
).pipe(Command.withDescription(detail(UPDATE_HELP)));

export const branchCommand = Command.make("branch").pipe(
  Command.withDescription(detail(BRANCH_HELP)),
  Command.withSubcommands([
    listCmd,
    getCmd,
    createCmd,
    deleteCmd,
    renameCmd,
    editorGroup,
    statusCmd,
    diffCmd,
    updateCmd,
  ])
);
