import { Effect, Option } from "effect";
import type { Database } from "./drizzle-service.server.js";
import { MAIN_BRANCH_NAME } from "./commit.js";
import { targetBranch } from "./target-branch.js";
import {
  mainBranchHeadId,
  openBranchNamed,
  openBranchRow,
} from "./branch-lookup.server.js";

export const DEFAULT_DRAFT_BRANCH = "draft";

export interface DuplicateSource {
  readonly branch: string;
  readonly commitId: string;
}

export const duplicateSourceOf = Effect.fn("duplicateSourceOf")(function* (
  db: Database,
  courseId: string
) {
  const target = yield* targetBranch;
  const named = Option.isSome(target) ? target.value.name : null;
  if (named !== null && named !== MAIN_BRANCH_NAME) {
    const { draftId } = yield* openBranchNamed(db, courseId, named);
    return { branch: named, commitId: draftId } satisfies DuplicateSource;
  }
  const headId = yield* mainBranchHeadId(db, courseId);
  if (headId !== null) {
    return {
      branch: MAIN_BRANCH_NAME,
      commitId: headId,
    } satisfies DuplicateSource;
  }
  const draft = yield* openBranchRow(db, courseId, DEFAULT_DRAFT_BRANCH).pipe(
    Effect.map((row) => row.draftId),
    Effect.catchTag("BranchRefusedError", () => Effect.succeed(null))
  );
  return draft === null
    ? null
    : ({
        branch: DEFAULT_DRAFT_BRANCH,
        commitId: draft,
      } satisfies DuplicateSource);
});
