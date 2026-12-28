import path from "node:path";
import { Effect } from "effect";
import { FileSystem } from "@effect/platform";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import {
  computeVideoExportHash,
  exportClipMockupsOf,
  toExportClips,
} from "@/services/export-hash";
import { SIDECAR_SUFFIX } from "@/services/export-sha256-sidecar";
import { storageRootsConfig } from "@/services/storage-roots";
import {
  assertUnderFinishedVideos,
  listFinishedVideosDirectories,
} from "@/services/finished-videos.server";
import { exportHashRenameRecorded } from "@/services/export-hash-rename";

const RETIRED_ANIMATIC_EXPORT = ".animatic";

/**
 * Garbage-collect stale exported files for a course.
 *
 * Collects valid hashes across every Commit and open Branch Draft, deletes any
 * `{courseId}-*.mp4` files — and their `.sha256` digest sidecars — in the
 * `finished-videos/` folder of every Storage Root whose hash is not in that
 * set.
 *
 * REFUSES TO RUN (deletes nothing, returns `[]`) until the Exported Video
 * rename script has recorded that every export was renamed to its
 * root-relative Export Hash (`exportHashRenameRecorded`). Before that, every
 * finished video on disk is still named by its old, absolute-path hash, which
 * no current Video computes — so a GC in that window would delete every
 * export. See `apps/local/scripts/storage-rename-exports.ts`.
 *
 * A Video's Export covers its Clip Mockups too (`computeVideoExportHash`),
 * so each Video's active Clip Mockups are read, one query per Version. A file
 * left behind by the retired Animatic export (`{courseId}-{hash}.animatic.mp4`)
 * is never touched.
 *
 * Returns the list of deleted file paths.
 */
export const garbageCollect = (courseId: string) =>
  Effect.gen(function* () {
    const versionOps = yield* CommitOperationsService;
    const fs = yield* FileSystem.FileSystem;
    const roots = yield* storageRootsConfig;

    if (!(yield* exportHashRenameRecorded(roots))) {
      yield* Effect.logWarning(
        `export GC skipped for ${courseId}: the Exported Video rename to root-relative Export Hashes has not been recorded yet (run apps/local/scripts/storage-rename-exports.ts --apply)`
      );
      return [];
    }

    const prefix = `${courseId}-`;
    const listed = yield* listFinishedVideosDirectories(roots);
    const clipMockupOps = yield* ClipMockupOperationsService;

    const versionsMeta = yield* versionOps.getCommitsAndOpenDrafts(courseId);
    const allValidHashes = new Set<string>();

    for (const meta of versionsMeta) {
      const version = yield* versionOps.getVersionWithSections(meta.id);
      const videos = version.sections.flatMap((section) =>
        section.lessons.flatMap((lesson) => lesson.videos)
      );
      const clipMockupRows =
        yield* clipMockupOps.listExportClipMockupRowsByVideoIds(
          videos.map((video) => video.id)
        );
      for (const video of videos) {
        const hash = computeVideoExportHash({
          clips: toExportClips(video.clips),
          format: video.format,
          storageRoots: roots,
          clipMockups: exportClipMockupsOf(
            video.lineageId,
            video.clips,
            clipMockupRows.filter((row) => row.videoId === video.id)
          ),
        });
        if (hash) allValidHashes.add(hash);
      }
    }

    // An export and its digest sidecar share one Export Hash and one fate: the
    // sidecar describes only that file, so it is stale exactly when that file
    // is. Listed longest-first so `.mp4.sha256` is stripped before `.mp4`.
    const suffixes = [`.mp4${SIDECAR_SUFFIX}`, ".mp4"];

    const deleted: string[] = [];
    for (const { dir, files } of listed) {
      for (const file of files) {
        if (!file.startsWith(prefix)) continue;
        const suffix = suffixes.find((s) => file.endsWith(s));
        if (!suffix) continue;
        const hash = file.slice(prefix.length, -suffix.length);
        if (hash.endsWith(RETIRED_ANIMATIC_EXPORT)) continue;
        if (allValidHashes.has(hash)) continue;
        const filePath = yield* assertUnderFinishedVideos(
          roots,
          path.join(dir, file)
        );
        yield* fs.remove(filePath);
        deleted.push(filePath);
      }
    }

    return deleted;
  });
