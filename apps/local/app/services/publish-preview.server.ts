import { Effect } from "effect";
import { VersionOperationsService } from "@/services/db-version-operations.server";
import { publishStatusOf, type Commit } from "@cvm/core/services/commit";
import { generateReleasePreview } from "./changelog-service";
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
  const versionOps = yield* VersionOperationsService;
  const commits = yield* versionOps.getCommits(input.courseId);
  const head = commits[0];
  if (head === undefined) return null;

  const receipt = yield* readPublishReceipt({ courseName: input.courseName });
  const live = pickLiveCommit(commits, receipt);

  const trees = yield* versionOps.getCommitsWithStructureByIds(
    input.courseId,
    live === null ? [head.id] : [head.id, live.id]
  );
  const headTree = trees.find((t) => t.id === head.id);
  const liveTree =
    live === null ? null : (trees.find((t) => t.id === live.id) ?? null);
  if (headTree === undefined) return null;

  return {
    headCommitId: head.id,
    live: live === null ? null : { id: live.id, name: live.name },
    changelog: generateReleasePreview(headTree, liveTree),
  } satisfies ReleasePreview;
});
