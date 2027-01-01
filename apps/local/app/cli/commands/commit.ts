import { Args, Command } from "@effect/cli";
import { Effect } from "effect";
import { entityIdOption } from "../entity-id";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import {
  detail,
  emitGet,
  emitNdjson,
  emitObject,
  resolveCommitId,
} from "@/cli/helpers";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { shortCommitId } from "@cvm/core/services/commit-short-id";
import {
  MAIN_BRANCH_NAME,
  publishStatusOf,
  type Commit,
  type WithMaker,
} from "@cvm/core/services/commit";

export const COMMIT_HELP = `Read Commits — the immutable copies of a Course's Draft, each with a message.

A Commit captures a whole Course tree (Sections, Lessons, Videos) and never
changes. A DRAFT is a Branch's one mutable working copy, and it is NOT a
Commit: these verbs never show it (read it with 'cvm course get --branch
<name>'). Every Course has a MAIN BRANCH ('cvm branch --help'), which has no
Draft and whose head moves only when a Change Request merges. Commits form a
graph: each Commit names its parents, and a Commit made on a Branch has that
Branch's previous head as its parent.

A Commit is made by 'cvm course commit --branch <name>', by 'cvm commit
revert' (on its revert Branch), and by merging a Change Request (a Merge
Commit on main). A failed Publish deletes nothing: its Commit shows "failed".

OUTPUT FIELDS
  id           Commit id (use this to pin --commit on other nouns).
  shortId      The id's first 7 characters, as git shows a short SHA.
               Anywhere a Commit id is taken (--commit, get, revert), its
               short id or any longer prefix of 4+ characters works too, so
               long as only one Commit starts with it; a prefix more than one
               Commit starts with exits 3 (use more characters).
  courseId     id of the owning Course.
  message      The Commit Message. Its first line is the summary, and the
               publish name of a Published Commit. Two Commits may share it:
               the short id tells them apart.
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
  revert <id>                  WRITE: undo one Commit on main through a new
                               Branch and a Change Request ('revert --help').

EXAMPLES
  cvm commit list --course course_123
  cvm commit list --course course_123 | jq -r 'select(.isHead).id'
  cvm commit get ver_abc
  cvm commit get 1a2b3c4`;

const LIST_HELP = `List a Course's Commits, newest first.

Requires --course <courseId>. Output is NDJSON (one compact Commit per line).
The Draft is not a Commit and is never listed. The line with isHead true is
the Main Branch's head. A Course never Committed prints nothing and exits 0.

EXAMPLES
  cvm commit list --course course_123
  cvm commit list --course course_123 | jq -r '[.id, (.message | split("\\n")[0])] | @tsv'`;

const GET_HELP = `Fetch one or more Commits by id or short id (variadic).

Each result is the Commit plus its Sections (id, path, order, description),
but not the Lessons or Videos inside them ('cvm course tree --commit <id>
<courseId>' descends). One
id => one pretty JSON object; several => NDJSON of the found Commits, with any
missing ids reported on stderr and exit code 2. The Draft's id is not a Commit
and is reported missing. A prefix more than one Commit starts with exits 3.

EXAMPLES
  cvm commit get ver_abc
  cvm commit get ver_abc ver_def | jq '.sections | length'`;

const courseOpt = entityIdOption("course", "course");

const parentsOf = (commit: {
  readonly parents: ReadonlyArray<{ readonly parentId: string }>;
}) => commit.parents.map((p) => p.parentId);

export const toCommitJson = (commit: WithMaker<Commit>) => ({
  id: commit.id,
  shortId: shortCommitId(commit.id),
  courseId: commit.repoId,
  message: commit.message,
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
        Effect.flatMap(resolveCommitId(svc, id), (full) =>
          svc.getCommitWithSections(full)
        )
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

export const COMMIT_REVERT_HELP = `Revert a Commit on main (WRITE: makes a Branch and a Change Request).

A REVERT undoes one chosen Commit's changes and keeps everything after it.
Any Commit in the Main Branch's history can be reverted: a merged Change
Request's merge Commit (undoing the whole Change Request), or one Commit from
inside it (undoing just that Commit). main is never written: it moves only
when the Change Request merges, by someone with Can Merge.

WHAT IT DOES
  1. Merges, 3-way by Lineage: Base = the reverted Commit, ours = main's head,
     theirs = the reverted Commit's first parent.
  2. Puts the result on a new Branch, 'revert-<first 8 characters of the id>',
     owned by you, as a Commit named 'Revert "<reverted name>"'.
  3. Opens a Change Request for it, with the same title.
  What the reverted Commit added is archived (restorable), what it archived
  is restored with its old Lineage, and what it edited goes back. Archived
  Clips and Clip Mockup comments are kept. A Revert can itself be reverted.

CONFLICTS
  When later Commits changed the same fields, the Conflicts land on the revert
  Branch and no Commit is made yet. Resolve each with 'cvm conflict resolve
  --branch <branch>', Commit with 'cvm course commit --branch <branch>', then
  merge the Change Request.

PERMISSIONS
  Any Member may revert; merging its Change Request needs Can Merge.

OUTPUT
  One pretty JSON object:
    branch           the revert Branch's name
    revertedCommitId the Commit undone
    restoredCommitId its first parent, whose content it went back to
    commit           the revert Commit on the Branch ({ id, name }), or null
                     while Conflicts wait
    changeRequest    the Change Request opened ({ id, title, state })
    conflicts        the Conflicts on the Branch ('cvm conflict list' fields)

EXIT CODES
  0  Reverted onto the Branch (with or without Conflicts).
  2  NotFoundError: no such Commit (the Draft is not a Commit).
  3  AmbiguousCommitIdError: more than one Commit starts with that prefix.
  3  RevertRefusedError, with a reason. Nothing was written:
       not-on-main        the Commit is not in main's history;
       first-commit       the Course's first Commit has no parent;
       already-reverting  its revert Branch is open: merge or delete it;
       nothing-to-revert  main no longer holds any of its changes.
  5  NotAllowedError: you are not a Member of the Course.

EXAMPLES
  cvm commit list --course course_123
  cvm commit revert commit_456
  cvm change-request merge <changeRequestId>`;

const revertCmd = Command.make(
  "revert",
  { id: Args.text({ name: "commitId" }) },
  ({ id }) =>
    Effect.gen(function* () {
      const revert = yield* Effect.flatMap(CommitOperationsService, (svc) =>
        Effect.flatMap(resolveCommitId(svc, id), (full) =>
          svc.revertCommit(full)
        )
      );
      yield* emitObject({
        branch: revert.branch,
        revertedCommitId: revert.reverted.id,
        restoredCommitId: revert.restored.id,
        commit: revert.commit,
        changeRequest: {
          id: revert.changeRequest.id,
          title: revert.changeRequest.title,
          state: revert.changeRequest.state,
        },
        conflicts: revert.conflicts,
      });
    })
).pipe(Command.withDescription(detail(COMMIT_REVERT_HELP)));

export const commitCommand = Command.make("commit").pipe(
  Command.withDescription(detail(COMMIT_HELP)),
  Command.withSubcommands([listCmd, getCmd, revertCmd])
);
