import { Effect } from "effect";
import {
  NotFoundError,
  type UnknownDBServiceError,
} from "./db-service-errors.js";
import {
  isCommit,
  isDraft,
  mainBranchOf,
  type Branch,
  type DraftOrCommitRow,
} from "./commit.js";

interface DraftAndCommitReaders<
  WithSections extends DraftOrCommitRow,
  Successor,
> {
  readonly getDraftAndCommits: (
    repoId: string
  ) => Effect.Effect<DraftOrCommitRow[], UnknownDBServiceError>;
  readonly findDraftRow: (
    repoId: string
  ) => Effect.Effect<DraftOrCommitRow | undefined, UnknownDBServiceError>;
  readonly getDraftOrCommitById: (
    versionId: string
  ) => Effect.Effect<DraftOrCommitRow, NotFoundError | UnknownDBServiceError>;
  readonly getVersionWithSections: (
    versionId: string
  ) => Effect.Effect<WithSections, NotFoundError | UnknownDBServiceError>;
  readonly findVersionSuccessor: Successor;
}

const notACommit = (type: string, commitId: string) =>
  new NotFoundError({
    type,
    params: { commitId },
    message: `${commitId} is not a Commit (it may be the Draft)`,
  });

export const createCommitOps = <
  WithSections extends DraftOrCommitRow,
  Successor,
>(
  readers: DraftAndCommitReaders<WithSections, Successor>
) => {
  const getCommits = Effect.fn("getCommits")(function* (courseId: string) {
    const rows = yield* readers.getDraftAndCommits(courseId);
    return rows.filter(isCommit);
  });

  const getCommitById = Effect.fn("getCommitById")(function* (
    commitId: string
  ) {
    const row = yield* readers.getDraftOrCommitById(commitId);
    if (!isCommit(row)) {
      return yield* notACommit("getCommitById", commitId);
    }
    return row;
  });

  const getCommitWithSections = Effect.fn("getCommitWithSections")(function* (
    commitId: string
  ) {
    const row = yield* readers.getVersionWithSections(commitId);
    if (!isCommit(row)) {
      return yield* notACommit("getCommitWithSections", commitId);
    }
    return row;
  });

  const getDraft = Effect.fn("getDraft")(function* (courseId: string) {
    const row = yield* readers.findDraftRow(courseId);
    return row !== undefined && isDraft(row) ? row : undefined;
  });

  const getMainBranch = Effect.fn("getMainBranch")(function* (
    courseId: string
  ) {
    const draft = yield* getDraft(courseId);
    if (draft === undefined) {
      return yield* new NotFoundError({
        type: "getMainBranch",
        params: { courseId },
        message: `Course ${courseId} has no Draft, so no Main Branch`,
      });
    }
    const commits = yield* getCommits(courseId);
    const branch: Branch = mainBranchOf(draft, commits);
    return branch;
  });

  return {
    getCommits,
    getCommitById,
    getCommitWithSections,
    getDraft,
    getMainBranch,
    findDraftSuccessor: readers.findVersionSuccessor,
  };
};
