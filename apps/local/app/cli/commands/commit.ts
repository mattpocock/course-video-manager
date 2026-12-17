import { Args, Command } from "@effect/cli";
import { Effect } from "effect";
import { entityIdOption } from "../entity-id";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { detail, emitGet, emitNdjson } from "@/cli/helpers";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import {
  MAIN_BRANCH_NAME,
  publishStatusOf,
  type Commit,
  type WithMaker,
} from "@cvm/core/services/commit";

export const COMMIT_HELP = `Read Commits — the immutable, named copies of a Course's Draft.

A Commit captures a whole Course tree (Sections, Lessons, Videos) and never
changes. The DRAFT is the Course's one mutable working copy, and it is NOT a
Commit: these verbs never show it (read it with 'cvm course get'). Every
Course has a MAIN BRANCH ('cvm branch --help'), which holds the Draft and
whose head is the newest Commit. Commits form a graph: each Commit names its
parents, and a Commit made on a Branch has that Branch's previous head as its
parent. Today history is a line, so every Commit but the first has exactly one.

A Commit is made by 'cvm course commit' (or the publish page's Commit), and
by every Commit and Publish, which Commits the Draft and then releases that
Commit. A failed Publish deletes nothing: its Commit shows "failed".

OUTPUT FIELDS
  id           Commit id (use this to pin --commit on other nouns).
  courseId     id of the owning Course.
  name         The Commit's name (a Published one's is its publish name).
  description  The Commit's description.
  publishStatus
               The outcome of the Commit's latest Publish: "none" (never
               Published) | "in_progress" (a Publish is running, or was cut
               off: 'cvm course publish reconcile') | "landed" | "failed"
               (Publish it again while it is the head). Not to be confused
               with a Lesson's Publish Status ('cvm course readiness').
  createdAt    When the Commit was made.
  madeBy       The User who made it: a Person ("matt") or an Agent
               ("matt/legacy"), the Acting User of the Commit, Revert or
               Publish that made it. null for a Commit made by a CVM from
               before Users recorded it.
  madeByBackfilled
               true when madeBy was filled in afterwards rather than recorded:
               every Commit made before Users is Matt's, backfilled.
  parents      The ids of the Commits it was made on top of, first parent
               first; [] for the Course's first Commit (list and get only).
  isHead       true for the Main Branch's head, read from 'cvm branch' (list
               only).

VERBS
  list --course <courseId>     The Course's Commits, newest first (NDJSON).
  get <id...>                  One or more Commits by id (+ shallow Sections).

EXAMPLES
  cvm commit list --course course_123
  cvm commit list --course course_123 | jq -r 'select(.isHead).id'
  cvm commit get ver_abc`;

const LIST_HELP = `List a Course's Commits, newest first.

Requires --course <courseId>. Output is NDJSON (one compact Commit per line).
The Draft is not a Commit and is never listed. The line with isHead true is
the Main Branch's head. A Course never Committed prints nothing and exits 0.

EXAMPLES
  cvm commit list --course course_123
  cvm commit list --course course_123 | jq -r '[.id, .name] | @tsv'`;

const GET_HELP = `Fetch one or more Commits by id (variadic, ids only).

Each result is the Commit plus its Sections (id, path, order, description),
but not the Lessons or Videos inside them ('cvm course tree --commit <id>
<courseId>' descends). One
id => one pretty JSON object; several => NDJSON of the found Commits, with any
missing ids reported on stderr and exit code 2. The Draft's id is not a Commit
and is reported missing.

EXAMPLES
  cvm commit get ver_abc
  cvm commit get ver_abc ver_def | jq '.sections | length'`;

const courseOpt = entityIdOption("course", "course");

const parentsOf = (commit: {
  readonly parents: ReadonlyArray<{ readonly parentId: string }>;
}) => commit.parents.map((p) => p.parentId);

export const toCommitJson = (commit: WithMaker<Commit>) => ({
  id: commit.id,
  courseId: commit.repoId,
  name: commit.name,
  description: commit.description,
  publishStatus: publishStatusOf(commit),
  createdAt: commit.createdAt,
  madeBy: commit.madeBy?.name ?? null,
  madeByBackfilled: commit.madeByBackfilled,
});

const listCmd = Command.make("list", { course: courseOpt }, ({ course }) =>
  Effect.gen(function* () {
    const commits = yield* Effect.flatMap(CommitOperationsService, (svc) =>
      svc.getCommits(course)
    );
    if (commits.length === 0) return;
    const branches = yield* Effect.flatMap(BranchOperationsService, (svc) =>
      svc.listBranches(course)
    );
    const headId = branches.find((b) => b.name === MAIN_BRANCH_NAME)?.head?.id;
    yield* emitNdjson(
      commits.map((commit) => ({
        ...toCommitJson(commit),
        parents: parentsOf(commit),
        isHead: commit.id === headId,
      }))
    );
  })
).pipe(Command.withDescription(detail(LIST_HELP)));

const ids = Args.text({ name: "id" }).pipe(Args.repeated);

const getCmd = Command.make("get", { ids }, ({ ids }) =>
  emitGet({
    entity: "commit",
    ids,
    fetch: (id) =>
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getCommitWithSections(id)
      ).pipe(
        Effect.catchTag("NotFoundError", () => Effect.succeed(undefined)),
        Effect.map((commit) =>
          commit === undefined
            ? undefined
            : {
                ...toCommitJson(commit),
                parents: parentsOf(commit),
                sections: commit.sections.map((s) => ({
                  id: s.id,
                  path: s.path,
                  order: s.order,
                  description: s.description,
                })),
              }
        )
      ),
  })
).pipe(Command.withDescription(detail(GET_HELP)));

export const commitCommand = Command.make("commit").pipe(
  Command.withDescription(detail(COMMIT_HELP)),
  Command.withSubcommands([listCmd, getCmd])
);
