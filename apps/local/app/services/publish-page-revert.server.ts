import { Effect } from "effect";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import type { PublishPageRevertResult } from "@/features/publish/revert-action";

const refused = (error: { message: string }): PublishPageRevertResult => ({
  refused: error.message,
});

export const revertFromPublishPage = (input: {
  readonly courseId: string;
  readonly commitId: string;
  readonly confirmed: boolean;
}) =>
  Effect.gen(function* () {
    if (!input.confirmed) {
      return refused({ message: "A Revert needs your confirmation." });
    }
    const commitOps = yield* CommitOperationsService;
    const { commit } = yield* commitOps.revertHeadCommit({
      courseId: input.courseId,
      commitId: input.commitId,
    });
    const result: PublishPageRevertResult = {
      reverted: { id: commit.id, name: commit.name },
    };
    return result;
  }).pipe(
    Effect.catchTags({
      RevertRefusedError: (error) => Effect.succeed(refused(error)),
      CommitNameTakenError: (error) => Effect.succeed(refused(error)),
    })
  );
