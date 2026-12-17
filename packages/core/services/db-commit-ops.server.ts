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
  type WithMaker,
} from "./commit.js";

type Row = WithMaker<DraftOrCommitRow>;

interface DraftAndCommitReaders<
  WithSections extends Row,
  Successor,
  Listed extends Row = Row,
> {
  readonly getDraftAndCommits: (
    repoId: string
  ) => Effect.Effect<Listed[], UnknownDBServiceError>;
  readonly findDraftRow: (
    repoId: string
  ) => Effect.Effect<Row | undefined, UnknownDBServiceError>;
  readonly getDraftOrCommitById: (
    versionId: string
  ) => Effect.Effect<Row, NotFoundError | UnknownDBServiceError>;
  readonly getVersionWithSections: (
    versionId: string
  ) => Effect.Effect<WithSections, NotFoundError | UnknownDBServiceError>;
  readonly findMainBranchHeadId: (
    courseId: string
  ) => Effect.Effect<string | null, UnknownDBServiceError>;
  readonly findVersionSuccessor: Successor;
}

const notACommit = (type: string, commitId: string) =>
  new NotFoundError({
    type,
    params: { commitId },
    message: `${commitId} is not a Commit (it may be the Draft)`,
  });

export const createCommitOps = <
  WithSections extends Row,
  Successor,
  Listed extends Row = Row,
>(
  readers: DraftAndCommitReaders<WithSections, Successor, Listed>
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
    const headId = yield* readers.findMainBranchHeadId(courseId);
    const branch: Branch = mainBranchOf(draft, commits, headId);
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
