import { Args, Command } from "@effect/cli";
import { Effect } from "effect";
import { entityIdOption } from "../entity-id";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { detail, emitGet, emitNdjson } from "@/cli/helpers";
import {
  publishStatusOf,
  type Commit,
  type WithMaker,
} from "@cvm/core/services/commit";

export const COMMIT_HELP = `Read Commits — the immutable, named copies of a Course's Draft.

A Commit captures a whole Course tree (Sections, Lessons, Videos) and never
changes. The DRAFT is the Course's one mutable working copy, and it is NOT a
Commit: these verbs never show it (read it with 'cvm course get'). Every Course has one Branch, its MAIN BRANCH: the Draft,
with the newest Commit as its head. History is linear: a Commit's parent is
the Course's previous Commit.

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
  isHead       true for the Main Branch's head, the newest Commit (list only).

VERBS
  list --course <courseId>     The Course's Commits, newest first (NDJSON).
  get <id...>                  One or more Commits by id (+ shallow Sections).

EXAMPLES
  cvm commit list --course course_123
  cvm commit list --course course_123 | jq -r 'select(.isHead).id'
  cvm commit get ver_abc`;

const LIST_HELP = `List a Course's Commits, newest first.

Requires --course <courseId>. Output is NDJSON (one compact Commit per line).
The Draft is not a Commit and is never listed. The first line, isHead true, is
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
    yield* emitNdjson(
      commits.map((commit, i) => ({ ...toCommitJson(commit), isHead: i === 0 }))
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
