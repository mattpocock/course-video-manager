import { Args, Command } from "@effect/cli";
import { Effect } from "effect";
import { entityIdOption } from "../entity-id";
import { detail, emitGet, emitNdjson } from "@/cli/helpers";
import {
  BranchOperationsService,
  type BranchView,
} from "@cvm/core/services/db-branch-operations.server";

export const BRANCH_HELP = `Read Branches — a Course's lines of Commits.

A Branch has a name, an owner, a state and a head Commit: its newest Commit,
which every Commit made on it moves forward. Every Course has one MAIN BRANCH,
named "main": open forever, owned by nobody, holding the Course's Draft, with
the Course's newest Commit as its head ('cvm commit list' marks it isHead). A
Course never Committed has an empty main (head null). For now main is the
Course's only Branch.

A Branch is never deleted: closing one ("merged" or "deleted") keeps its name,
owner and history. A name is unique among a Course's open Branches, and "main"
is reserved.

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

EXAMPLES
  cvm branch list --course course_123
  cvm branch list --course course_123 | jq -r 'select(.name == "main").head.id'
  cvm branch get br_abc`;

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

export const branchCommand = Command.make("branch").pipe(
  Command.withDescription(detail(BRANCH_HELP)),
  Command.withSubcommands([listCmd, getCmd])
);
