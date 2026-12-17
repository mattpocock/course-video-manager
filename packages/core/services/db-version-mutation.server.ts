import { courses, commits } from "../db/schema.js";
import type { Database } from "./drizzle-service.server.js";
import {
  type BranchRefusedError,
  CommitNameTakenError,
  type NotAllowedError,
  NotFoundError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import { isCommit, type Commit, type WithMaker } from "./commit.js";
import { ActingUser } from "./acting-user.js";
import { withDbTransaction } from "./with-db-transaction.server.js";
import { recordEdit } from "./edit-log.server.js";
import { authorize, authorizeBranch } from "./authorize.server.js";
import { openBranchNamed } from "./branch-lookup.server.js";
import { isMainDraftRow } from "./draft-row.js";
import { reportLanding, targetBranch } from "./target-branch.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { Effect, Option } from "effect";

export type CommitDraftInput = {
  courseId: string;
  name: string;
  description: string;
};

export type CopyDraftIntoCommit<A, E> = (
  transaction: Database,
  copy: { sourceId: string; commitId: string; parentCommitId: string | null }
) => Effect.Effect<A, E>;

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export const lockCourseForVersionMutation = (
  transaction: Database,
  repoId: string
) =>
  makeDbCall(() =>
    transaction.execute(
      sql`select ${courses.id} from ${courses} where ${courses.id} = ${repoId} for update`
    )
  );

const branchToCommit = (transaction: Database, courseId: string) =>
  Effect.gen(function* () {
    const target = yield* targetBranch;
    if (Option.isSome(target)) {
      const on = yield* openBranchNamed(
        transaction,
        courseId,
        target.value.name
      );
      if (on.branch.name !== MAIN_BRANCH_NAME) {
        yield* authorizeBranch(transaction, "branch.edit", on.branch);
        return on;
      }
    }
    yield* authorize(transaction, "commit.create", courseId);
    return null;
  });

/**
 * Commit (issue #2823): record the Draft as a new, immutable, named Commit.
 * Under the course lock and the Draft's row lock (the one every guarded write
 * takes), it copies the Draft's tree into a new row set stored `committed`,
 * then clears the Draft's `hasChanges`. The Draft keeps its rows, ids, Revs
 * and archived rows. Its parent is the Course's previous Commit by time.
 * Releases nothing.
 */
export const commitDraft = <A, E>(
  db: Database,
  input: CommitDraftInput,
  copyDraftIntoCommit: CopyDraftIntoCommit<A, E>
): Effect.Effect<
  { commit: WithMaker<Commit> } & A,
  | E
  | CommitNameTakenError
  | BranchRefusedError
  | NotAllowedError
  | NotFoundError
  | UnknownDBServiceError,
  ActingUser
> =>
  commitDraftThen(db, input, copyDraftIntoCommit, () => Effect.void).pipe(
    Effect.map(
      ({ after: _after, ...committed }) =>
        committed as { commit: WithMaker<Commit> } & A
    )
  );

export const commitDraftThen = <A, E, B, E2>(
  db: Database,
  input: CommitDraftInput,
  copyDraftIntoCommit: CopyDraftIntoCommit<A, E>,
  after: (
    transaction: Database,
    commit: Commit
  ) => Effect.Effect<B, E2, ActingUser>
): Effect.Effect<
  { commit: WithMaker<Commit>; after: B } & A,
  | E
  | E2
  | CommitNameTakenError
  | BranchRefusedError
  | NotAllowedError
  | NotFoundError
  | UnknownDBServiceError,
  ActingUser
> =>
  withDbTransaction(db, (transaction) =>
    Effect.gen(function* () {
      const maker = yield* ActingUser;
      yield* lockCourseForVersionMutation(transaction, input.courseId);
      const on = yield* branchToCommit(transaction, input.courseId);
      const [draft] = yield* makeDbCall(() =>
        transaction
          .select({ id: commits.id })
          .from(commits)
          .where(
            on === null
              ? and(eq(commits.repoId, input.courseId), isMainDraftRow)
              : eq(commits.id, on.draftId)
          )
          .for("update")
      );
      if (!draft) {
        return yield* new NotFoundError({
          type: "commitDraft",
          params: { courseId: input.courseId },
          message: `Course ${input.courseId} has no Draft to Commit`,
        });
      }
      const sameName = yield* makeDbCall(() =>
        transaction.query.commits.findFirst({
          where: and(
            eq(commits.repoId, input.courseId),
            eq(commits.name, input.name),
            ne(commits.commitState, "draft")
          ),
          columns: { id: true },
        })
      );
      if (sameName) {
        return yield* new CommitNameTakenError({
          repoId: input.courseId,
          name: input.name,
          existingVersionId: sameName.id,
        });
      }
      const parent =
        on === null
          ? yield* makeDbCall(() =>
              transaction.query.commits.findFirst({
                where: and(
                  eq(commits.repoId, input.courseId),
                  ne(commits.commitState, "draft")
                ),
                orderBy: desc(commits.createdAt),
                columns: { id: true },
              })
            )
          : on.branch.headCommitId === null
            ? undefined
            : { id: on.branch.headCommitId };
      const [row] = yield* makeDbCall(() =>
        transaction
          .insert(commits)
          .values({
            repoId: input.courseId,
            name: input.name,
            description: input.description,
            commitState: "committed",
            madeById: maker.id,
            ...(on === null ? {} : { branchId: on.branch.id }),
          })
          .returning()
      );
      if (!row || !isCommit(row)) {
        return yield* new UnknownDBServiceError({
          cause: "The Commit row was not returned",
        });
      }
      yield* recordEdit(transaction, {
        kind: "commit",
        id: row.id,
        action: "commit",
        commitId: row.id,
      });
      const copied = yield* copyDraftIntoCommit(transaction, {
        sourceId: draft.id,
        commitId: row.id,
        parentCommitId: parent?.id ?? null,
      });
      yield* makeDbCall(() =>
        transaction
          .update(commits)
          .set({ hasChanges: false })
          .where(eq(commits.id, draft.id))
      );
      yield* reportLanding(on?.branch.name ?? MAIN_BRANCH_NAME);
      const afterCommit = yield* after(transaction, row);
      const commit = { ...row, madeBy: { id: maker.id, name: maker.name } };
      return { ...copied, commit, after: afterCommit };
    })
  );
