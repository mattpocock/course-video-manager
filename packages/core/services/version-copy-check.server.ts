import { Effect } from "effect";
import type { Database } from "./drizzle-service.server.js";
import {
  UnknownDBServiceError,
  CommitCopyIncompleteError,
} from "./db-service-errors.js";
import {
  COPY_PATHS,
  countCarriedBelow,
  tableByShortName,
} from "./version-copy-manifest.js";

/**
 * The runtime half of the copy guard: run inside the Commit transaction, after
 * the copy. Every table the manifest says a Commit copies must have exactly as
 * many rows below the Commit as below the Draft — the live ones, and the
 * archived Clips (`keepsArchived`) with their Transcript Words, Web Links and
 * Overlays — or the Commit fails with
 * `CommitCopyIncompleteError` and the transaction rolls back. A table a
 * future copy forgets therefore refuses the Commit instead of silently
 * vanishing from it. Two count queries per table, scoped to one
 * row set each.
 */
export const assertCopyComplete = (
  transaction: Database,
  sourceVersionId: string,
  copyVersionId: string
) =>
  Effect.gen(function* () {
    const { tables } = COPY_PATHS.commit;
    for (const [name, decision] of Object.entries(tables)) {
      if (decision !== "copied") continue;
      const table = tableByShortName(name);
      const [sourceCount, copyCount] = yield* Effect.tryPromise({
        try: async () => [
          await countCarriedBelow(
            transaction,
            "commit",
            table,
            sourceVersionId
          ),
          await countCarriedBelow(transaction, "commit", table, copyVersionId),
        ],
        catch: (cause) => new UnknownDBServiceError({ cause }),
      });
      if (sourceCount !== copyCount) {
        return yield* new CommitCopyIncompleteError({
          table: name,
          sourceCount: sourceCount!,
          copyCount: copyCount!,
          sourceVersionId,
        });
      }
    }
  });
