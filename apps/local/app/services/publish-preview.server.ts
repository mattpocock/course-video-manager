import { commitMessageSummary } from "@cvm/core/services/commit-message";
import { Effect } from "effect";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { publishStatusOf, type Commit } from "@cvm/core/services/commit";
import { generateReleasePreview } from "./changelog-service";
import { mainHeadOf } from "./main-head.server";
import {
  readPublishReceipt,
  type PublishReceipt,
} from "./publish-receipt.server";

export type ReleasePreview = {
  readonly headCommitId: string;
  readonly live: { readonly id: string; readonly name: string } | null;
  readonly changelog: string;
};

const pickLiveCommit = (
  commitsNewestFirst: ReadonlyArray<Commit>,
  receipt: PublishReceipt
): Commit | null =>
  (receipt.state === "names"
    ? commitsNewestFirst.find((c) => c.id === receipt.commitId)
    : undefined) ??
  commitsNewestFirst.find((c) => publishStatusOf(c) === "landed") ??
  null;

export const previewRelease = Effect.fn("previewRelease")(function* (input: {
  courseId: string;
  courseName: string;
}) {
  const versionOps = yield* CommitOperationsService;
  const [commits, headId] = yield* Effect.all(
    [versionOps.getCommits(input.courseId), mainHeadOf(input.courseId)],
    { concurrency: "unbounded" }
  );
  const head = commits.find((c) => c.id === headId);
  if (head === undefined) return null;

  const receipt = yield* readPublishReceipt({ courseName: input.courseName });
  const live = pickLiveCommit(commits, receipt);

  const withStructure = yield* versionOps.getCommitsWithStructureByIds(
    input.courseId,
    live === null ? [head.id] : [head.id, live.id]
  );
  const headStructure = withStructure.find((t) => t.id === head.id);
  const liveStructure =
    live === null
      ? null
      : (withStructure.find((t) => t.id === live.id) ?? null);
  if (headStructure === undefined) return null;

  return {
    headCommitId: head.id,
    live:
      live === null
        ? null
        : { id: live.id, name: commitMessageSummary(live.message) },
    changelog: generateReleasePreview(headStructure, liveStructure),
  } satisfies ReleasePreview;
});
