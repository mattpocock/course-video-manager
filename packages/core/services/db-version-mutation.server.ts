import { courses, commits } from "../db/schema.js";
import type { Database } from "./drizzle-service.server.js";
import {
  CommitNameTakenError,
  type NotAllowedError,
  NotFoundError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import { isCommit, type Commit, type WithMaker } from "./commit.js";
import { ActingUser } from "./acting-user.js";
import { withDbTransaction } from "./with-db-transaction.server.js";
import { recordEdit } from "./edit-log.server.js";
import { authorize } from "./authorize.server.js";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { Effect } from "effect";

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
  | NotAllowedError
  | NotFoundError
  | UnknownDBServiceError,
  ActingUser
> =>
  withDbTransaction(db, (transaction) =>
    Effect.gen(function* () {
      yield* authorize(transaction, "commit.create", input.courseId);
      const maker = yield* ActingUser;
      yield* lockCourseForVersionMutation(transaction, input.courseId);
      const [draft] = yield* makeDbCall(() =>
        transaction
          .select({ id: commits.id })
          .from(commits)
          .where(
            and(
              eq(commits.repoId, input.courseId),
              eq(commits.commitState, "draft")
            )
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
      const parent = yield* makeDbCall(() =>
        transaction.query.commits.findFirst({
          where: and(
            eq(commits.repoId, input.courseId),
            ne(commits.commitState, "draft")
          ),
          orderBy: desc(commits.createdAt),
          columns: { id: true },
        })
      );
      const [row] = yield* makeDbCall(() =>
        transaction
          .insert(commits)
          .values({
            repoId: input.courseId,
            name: input.name,
            description: input.description,
            commitState: "committed",
            madeById: maker.id,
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
      const afterCommit = yield* after(transaction, row);
      const commit = { ...row, madeBy: { id: maker.id, name: maker.name } };
      return { ...copied, commit, after: afterCommit };
    })
  );
