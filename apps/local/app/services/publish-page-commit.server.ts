import { Effect } from "effect";
import { VersionOperationsService } from "@/services/db-version-operations.server";
import type { PublishPageCommitResult } from "@/features/publish/commit-action";

const refused = (reason: string): PublishPageCommitResult => ({
  refused: reason,
});

const committed = (commit: {
  id: string;
  name: string;
}): PublishPageCommitResult => ({
  committed: { id: commit.id, name: commit.name },
});

export const commitFromPublishPage = (input: {
  readonly courseId: string;
  readonly name: string;
  readonly description: string;
}) =>
  Effect.gen(function* () {
    const name = input.name.trim();
    if (name.length === 0) {
      return refused("A Commit needs a name.");
    }
    const versionOps = yield* VersionOperationsService;
    const { commit } = yield* versionOps.commitDraft({
      courseId: input.courseId,
      name,
      description: input.description.trim(),
    });
    return committed(commit);
  }).pipe(
    Effect.catchTag("CommitNameTakenError", (error) =>
      Effect.succeed(refused(error.message))
    )
  );
