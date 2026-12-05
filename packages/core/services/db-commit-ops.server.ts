import { Effect } from "effect";
import type { courseVersions } from "../db/schema.js";
import {
  NotFoundError,
  type UnknownDBServiceError,
} from "./db-service-errors.js";
import { isCommit, isDraft, mainBranchOf, type Branch } from "./commit.js";

type Row = typeof courseVersions.$inferSelect;

interface VersionReaders<WithSections extends Row, Successor> {
  readonly getCourseVersions: (
    repoId: string
  ) => Effect.Effect<Row[], UnknownDBServiceError>;
  readonly getDraftVersion: (
    repoId: string
  ) => Effect.Effect<Row | undefined, UnknownDBServiceError>;
  readonly getCourseVersionById: (
    versionId: string
  ) => Effect.Effect<Row, NotFoundError | UnknownDBServiceError>;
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

export const createCommitOps = <WithSections extends Row, Successor>(
  readers: VersionReaders<WithSections, Successor>
) => {
  const getCommits = Effect.fn("getCommits")(function* (courseId: string) {
    const rows = yield* readers.getCourseVersions(courseId);
    return rows.filter(isCommit);
  });

  const getCommitById = Effect.fn("getCommitById")(function* (
    commitId: string
  ) {
    const row = yield* readers.getCourseVersionById(commitId);
    if (!isCommit(row)) {
      return yield* notACommit("getCommitById", commitId);
    }
    return row;
  });

  const getCommitWithSections = Effect.fn("getCommitWithSections")(function* (
    commitId: string
  ) {
    const row = yield* readers.getVersionWithSections(commitId);
    if (row.commitState === "draft") {
      return yield* notACommit("getCommitWithSections", commitId);
    }
    return row;
  });

  const getDraft = Effect.fn("getDraft")(function* (courseId: string) {
    const row = yield* readers.getDraftVersion(courseId);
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
