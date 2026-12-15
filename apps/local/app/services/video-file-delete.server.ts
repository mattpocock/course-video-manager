import path from "node:path";
import { Data, Effect } from "effect";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { deleteVideoFile, videoFileRelativePathOf } from "./video-files";

export class VideoFileInCommitError extends Data.TaggedError(
  "VideoFileInCommitError"
)<{
  readonly path: string;
  readonly commitId: string;
  readonly commitName: string;
  readonly message: string;
}> {}

const refusalMessage = (
  relativePath: string,
  commitName: string,
  others: number
) => {
  const rest =
    others === 0
      ? ""
      : ` (and ${others} other Commit${others === 1 ? "" : "s"})`;
  return `Can't delete "${relativePath}": Commit "${commitName}" uses it${rest}. A Commit's files are kept.`;
};

export const deleteVideoFileByName = (
  lineageId: string,
  relativePath: string
) =>
  Effect.gen(function* () {
    const videoOps = yield* VideoOperationsService;
    const target = path.posix.normalize(relativePath.replaceAll("\\", "/"));
    const commits =
      yield* videoOps.getCommitThumbnailPathsByLineageId(lineageId);
    const using = commits.filter((commit) =>
      commit.paths.some(
        (stored) => videoFileRelativePathOf(stored, lineageId) === target
      )
    );
    const [newest] = using;
    if (newest !== undefined) {
      return yield* new VideoFileInCommitError({
        path: relativePath,
        commitId: newest.commitId,
        commitName: newest.commitName,
        message: refusalMessage(
          relativePath,
          newest.commitName,
          using.length - 1
        ),
      });
    }
    yield* deleteVideoFile(lineageId, relativePath);
  });
