import { Cause, Deferred, Effect, Exit } from "effect";
import { SidecarContext } from "./sidecar-context";
import { makeCoursePublishReads } from "./course-publish-reads";
import { dropboxAppCredentials } from "./dropbox-auth-service";
import { FileSystem } from "@effect/platform";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { VersionOperationsService } from "@/services/db-version-operations.server";
import { VideoExportService } from "./video-export-service";
import { VideoEditorLoggerService } from "./video-editor-logger-service";
import { OverlayRenderCacheService } from "./overlay-render-cache.server";
import { garbageCollect } from "./export-hash.server";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import { storageRootsConfig } from "./storage-roots";
import {
  exportVideoToItsAddress,
  type ExportStage,
} from "./course-publish-export-video";
import { type PlaceholderFloor } from "@/packages/course-json";
import { findShippingVideos as findShippingVideosCore } from "./course-publish-video-roster";
import {
  ExportError,
  PublishCommitFailedError,
  PublishValidationError,
} from "./course-publish-errors";
import { syncFrozenCourseVersionToDropbox } from "./course-publish-dropbox";
import { PendingVersionExistsError } from "@/services/db-service-errors";
import {
  runObservedExportLoop,
  type EmitPublishDetailEvent,
  type PublishStage,
} from "./course-publish-export-events";

export type { VideoForExport } from "./course-publish-reads";

export type PublishTarget =
  | {
      commitId: string;
      versionName?: undefined;
      versionDescription?: undefined;
    }
  | {
      commitId?: undefined;
      versionName: string;
      versionDescription: string;
    };

export type PublishOptions = PublishTarget & {
  courseId: string;
  includeTodoLessons: boolean;
  // The lowest Lesson Priority band whose unshippable Lessons are announced as
  // Placeholder Lessons. REQUIRED: `ANNOUNCE_NOTHING` is the announce-nothing
  // position, a real answer rather than an absent one, and each caller
  // normalises its own boundary to it (both the CLI flag and the SSE body
  // default to the `none` band).
  placeholderFloor: PlaceholderFloor;
  // The coarse publish lifecycle stage (validating → … → complete).
  onStageChange?: (stage: PublishStage) => void;
  // The Commit landed and its Publish started: from here until Promote, a
  // failure the service does not Discard itself leaves it Pending.
  onCommitted?: (committed: { commitId: string }) => void;
  // Per-video export events (same names/payloads as batchExport: `videos`,
  // `stage`, `complete`, `error` keyed by videoId) plus the landing's
  // `progress` percentage — pure observability.
  onDetailEvent?: EmitPublishDetailEvent;
};

export class CoursePublishService extends Effect.Service<CoursePublishService>()(
  "CoursePublishService",
  {
    effect: Effect.gen(function* () {
      const versionOps = yield* VersionOperationsService;
      // The read side — where an export lives, whether it is there, and the
      // publish gate — is the app server's too (`CoursePublishReadService`);
      // this service adds the work only the Sidecar may run.
      const reads = yield* makeCoursePublishReads;
      const { validatePublishability } = reads;
      const storageRoots = yield* storageRootsConfig;
      // Export GC judges Exported Animatics by their Clip Mockups. Closed
      // over here, so no caller of this service inherits the requirement.
      const clipMockupOps = yield* ClipMockupOperationsService;
      const collectGarbage = (courseId: string) =>
        garbageCollect(courseId).pipe(
          Effect.provideService(ClipMockupOperationsService, clipMockupOps)
        );

      // The export step itself lives in ./course-publish-export-video so it
      // can be read — and grown — on its own. Its deps are closed over here so
      // callers of this service don't inherit them.
      const exportContext = yield* Effect.context<
        | VideoOperationsService
        | VideoExportService
        | VideoEditorLoggerService
        | OverlayRenderCacheService
        | FileSystem.FileSystem
      >();
      const exportVideoCore = Effect.fn("exportVideoCore")(function* (
        videoId: string,
        onStage?: (stage: ExportStage) => void,
        onProgress?: (info: { stage: ExportStage; percent: number }) => void
      ) {
        return yield* exportVideoToItsAddress({
          videoId,
          storageRoots,
          onStage,
          onProgress,
        }).pipe(Effect.provide(exportContext));
      });

      const exportVideo = Effect.fn("exportVideo")(function* (
        videoId: string,
        onStage?: (stage: "concatenating-clips" | "normalizing-audio") => void,
        onProgress?: (info: {
          stage: "concatenating-clips" | "normalizing-audio";
          percent: number;
        }) => void
      ) {
        // An export is a Job: only the Sidecar runs it (sidecar-context.ts).
        yield* SidecarContext;
        const { targetPath, owner } = yield* exportVideoCore(
          videoId,
          onStage,
          onProgress
        );
        if (owner.kind === "course") {
          yield* collectGarbage(owner.courseId);
        }
        return targetPath;
      });

      // The publish/export roster walk lives in ./course-publish-video-roster
      // so it can be read on its own. Its deps are closed over here so callers
      // of this service don't inherit them.
      const rosterContext = yield* Effect.context<
        VersionOperationsService | FileSystem.FileSystem
      >();
      const findShippingVideos = Effect.fn("findShippingVideos")(function* (
        versionId: string,
        includeTodoLessons: boolean
      ) {
        return yield* findShippingVideosCore(
          versionId,
          includeTodoLessons
        ).pipe(Effect.provide(rosterContext));
      });

      const batchExport = Effect.fn("batchExport")(function* (
        versionId: string,
        includeTodoLessons: boolean,
        onDetailEvent?: EmitPublishDetailEvent,
        /**
         * Videos this batch must leave alone: a re-run of a Batch export Job
         * skips the ones it already handed on as their own export Jobs.
         */
        skipVideoIds: ReadonlySet<string> = new Set()
      ) {
        // A Batch export is a Job: only the Sidecar runs it, never a request
        // a browser tab keeps alive (sidecar-context.ts).
        yield* SidecarContext;
        const shipping = yield* findShippingVideos(
          versionId,
          includeTodoLessons
        );
        const courseId = shipping.courseId;
        const unexportedVideos = shipping.unexportedVideos.filter(
          (video) => !skipVideoIds.has(video.id)
        );

        yield* runObservedExportLoop({
          unexportedVideos,
          exportVideo: exportVideoCore,
          onDetailEvent,
          afterAFailure: "keep-going",
        });

        if (unexportedVideos.length === 0) return;

        // GC once after all exports
        yield* collectGarbage(courseId);
      });

      const publishUnlocked = Effect.fn("publishUnlocked")(function* (
        options: PublishOptions
      ) {
        const {
          courseId,
          includeTodoLessons,
          placeholderFloor,
          onStageChange,
          onCommitted,
          onDetailEvent,
        } = options;
        onStageChange?.("validating");

        // Before the Commit, before any encoding — see `dropboxAppCredentials`.
        yield* dropboxAppCredentials;

        const draft = yield* versionOps.getDraft(courseId);
        if (!draft) {
          return yield* Effect.die(new Error("No version found for course"));
        }

        onStageChange?.("committing");
        const stranded = yield* versionOps.getPendingVersion(courseId);
        if (stranded) {
          return yield* new PendingVersionExistsError({
            repoId: courseId,
            pendingVersionId: stranded.id,
          });
        }
        const { commit, previousState } =
          options.commitId === undefined
            ? yield* versionOps
                .commitDraftAndStartPublish({
                  courseId,
                  name: options.versionName,
                  description: options.versionDescription,
                })
                .pipe(
                  Effect.map((started) => ({
                    ...started,
                    previousState: null,
                  })),
                  Effect.catchTag("CommitNameTakenError", (cause) =>
                    Effect.fail(
                      new PublishValidationError({
                        versionNameTaken: cause.name,
                      })
                    )
                  )
                )
            : yield* versionOps.startPublish({
                courseId,
                commitId: options.commitId,
              });
        onCommitted?.({ commitId: commit.id });

        const endFailedPublish = (why: string) =>
          previousState === null
            ? Effect.logWarning(
                `publish: discarding Pending Version ${commit.id}: ${why}`
              ).pipe(
                Effect.zipRight(
                  versionOps.discardPendingVersion(commit.id, {
                    restoreDraftChanges: draft.hasChanges,
                  })
                )
              )
            : Effect.logWarning(
                `publish: Commit ${commit.id} did not land, back to ${previousState}: ${why}`
              ).pipe(
                Effect.zipRight(
                  versionOps.abandonPublish(commit.id, previousState)
                )
              );

        const validation = yield* validatePublishability(
          commit.id,
          placeholderFloor
        ).pipe(
          Effect.tapError(() =>
            endFailedPublish("its Publish Readiness could not be read")
          )
        );
        const position = includeTodoLessons
          ? validation.withTodo
          : validation.withoutTodo;
        const { courseViewLintCount } = position;
        if (courseViewLintCount > 0) {
          yield* endFailedPublish("the Commit is not lint-clean");
          return yield* new PublishValidationError({
            courseViewLintCount,
          });
        }

        // Re-walk with titles so both halves are observable per Video — the
        // export step emits the same events the standalone batchExport does,
        // and the upload phase draws its task roster from the same walk. The
        // Export Hash is untouched by the Commit: it copies Clip filenames,
        // source timings and order verbatim, so this walk of the Commit sees
        // exactly what validation saw in the Draft.
        //
        // Every Unexported Video this walk finds is exported. No encode is
        // ever cancelled on the strength of a copy that has not happened yet:
        // what Dropbox receives is decided by each Video's BYTES, and this
        // machine has no bytes to compare until the encode has produced them.
        // The saving survives because the encode is reproducible — a Video
        // whose bytes Dropbox already holds is still copied rather than
        // uploaded — so reuse now costs GPU time instead of a wrong Bundle
        // (issue #1562).
        const { unexportedVideos, shippingVideos } = yield* findShippingVideos(
          commit.id,
          includeTodoLessons
        );

        // Announce the whole roster before either pool starts, so every Video
        // has a task from the outset rather than appearing when its bytes
        // happen to move.
        onDetailEvent?.({
          event: "upload-videos",
          data: { videos: shippingVideos },
        });

        // THE HANDOFF QUEUE between two pools that must not share a budget:
        // the export pool (six Videos in flight, two of them encoding at a
        // time) and the upload pool (network-bound, its own limit). One latch
        // per Video still to encode; a Video already exported has none and is
        // ready immediately. The upload pool waits on a single Video's latch
        // rather than on the export phase as a whole, which is what makes the
        // two overlap.
        const exportLatches = new Map<
          string,
          Deferred.Deferred<void, ExportError>
        >();
        for (const video of unexportedVideos) {
          exportLatches.set(
            video.id,
            yield* Deferred.make<void, ExportError>()
          );
        }
        const awaitVideoReady = (videoId: string) => {
          const latch = exportLatches.get(videoId);
          return latch ? Deferred.await(latch) : Effect.void;
        };

        // A Video with no latch already has its bytes on disk: it is waiting
        // for a slot in the upload pool from the very first moment, never
        // encoding.
        for (const video of shippingVideos) {
          if (exportLatches.has(video.id)) continue;
          onDetailEvent?.({
            event: "upload-queued",
            data: { videoId: video.id },
          });
        }

        if (unexportedVideos.length > 0) onStageChange?.("exporting");
        onStageChange?.("uploading");

        const exportPhase = Effect.gen(function* () {
          if (unexportedVideos.length === 0) {
            return { failedVideoIds: [], failures: [] };
          }
          return yield* runObservedExportLoop({
            unexportedVideos,
            exportVideo: exportVideoCore,
            onDetailEvent,
            // One Video that will not export means this Publish cannot ship:
            // stop the other encodes rather than finish them for nothing.
            afterAFailure: "stop",
            onVideoSettled: ({ videoId, exported }) => {
              const latch = exportLatches.get(videoId)!;
              if (exported) {
                // Out of the export pool, into the upload queue — the one
                // moment a Video is genuinely waiting rather than working.
                onDetailEvent?.({
                  event: "upload-queued",
                  data: { videoId },
                });
              }
              return exported
                ? Deferred.succeed(latch, undefined)
                : Deferred.fail(
                    latch,
                    new ExportError({
                      message: `Export failed for video ${videoId}`,
                    })
                  );
            },
          });
        }).pipe(
          // Never strand the upload pool waiting on a latch the export pool
          // will now never settle. Completing an already-settled latch is a
          // no-op, so this only catches the abnormal exits.
          Effect.ensuring(
            Effect.forEach(
              exportLatches.values(),
              (latch) =>
                Deferred.fail(
                  latch,
                  new ExportError({
                    message: "Export did not complete",
                  })
                ),
              { discard: true }
            )
          ),
          // A failed export fails this phase, so the Effect.all below
          // interrupts the landing at once instead of letting it finish the
          // uploads of a Bundle that can never land.
          Effect.filterOrFail(
            (result) => result.failures.length === 0,
            (result) =>
              new PublishValidationError({
                failedExportVideoIds: result.failedVideoIds,
                exportFailureMessage: result.failures[0]?.message,
              })
          )
        );

        // Landing: the upload to Dropbox, ending in the atomic `course.json`
        // rename — the receipt; the release lands when it is written. A caught
        // failure is TERMINAL for this Pending Version (issue #1401): retry
        // the landing once in-flight (`sync_failed` only), then auto-Discard.
        // The sync is content-addressed and idempotent, so a later re-publish
        // re-uploads nothing that already landed.
        const landOnce = syncFrozenCourseVersionToDropbox({
          courseId,
          courseVersionId: commit.id,
          includeTodoLessons,
          placeholderFloor,
          onDetailEvent,
          awaitVideoReady,
        });
        const landingPhase = Effect.exit(
          landOnce.pipe(
            Effect.catchAll((error) =>
              Effect.logWarning(
                "publish: the release did not land in Dropbox, retrying the landing once",
                error
              ).pipe(Effect.zipRight(landOnce))
            )
          )
        );

        // The two pools run side by side. The landing is captured as an Exit,
        // so it never interrupts an encode. A failed export DOES end the run:
        // the release cannot land without that Video, so the landing is
        // interrupted mid-transfer (the sync is content-addressed and
        // idempotent; nothing lands before the `course.json` rename) and the
        // Publish fails now, not after every other Video has encoded.
        const [, landingExit] = yield* Effect.all([exportPhase, landingPhase], {
          concurrency: 2,
        }).pipe(
          Effect.tapErrorTag("PublishValidationError", () =>
            // A Pending Version exists by the time export can fail, so Discard
            // it rather than strand it for manual reconciliation. The error
            // the caller sees is the failed export, ahead of whatever the
            // landing made of it.
            endFailedPublish("an export failed")
          )
        );
        if (Exit.isFailure(landingExit)) {
          yield* endFailedPublish("the release did not land in Dropbox");
          return yield* new PublishCommitFailedError({
            discardedVersionId: commit.id,
            newDraftVersionId: draft.id,
            reason: "sync_failed",
            // `sync_failed` names no cause; the Exit is the only place one is.
            message: Cause.pretty(landingExit.cause),
          });
        }
        if (landingExit.value.missingVideos.length > 0) {
          // Missing assets are deterministic — retrying cannot conjure the
          // files — so Discard immediately, naming the missing Videos.
          yield* endFailedPublish("video files are missing");
          return yield* new PublishCommitFailedError({
            discardedVersionId: commit.id,
            newDraftVersionId: draft.id,
            reason: "missing_assets",
            missingVideoIds: landingExit.value.missingVideos.map(
              (video) => video.videoId
            ),
          });
        }

        // Promote: the receipt landed, so the Pending Version is Published.
        yield* Effect.logInfo("publish: promoting", commit.id);
        yield* versionOps.promotePendingVersion(commit.id);
        yield* Effect.logInfo("publish: promoted", commit.id);

        // Reclaim stale exports LAST, once every byte has gone past and the
        // Version is Published. GC deletes any Exported Video whose Export
        // Hash is unreachable from current database state and cannot tell a
        // file being streamed to Dropbox from an abandoned one — so it must
        // never run while uploads are in flight. Nothing depends on it, so
        // its failure is logged, never the Publish's: failing here would
        // leave a published release reported as failed.
        if (unexportedVideos.length > 0) {
          yield* collectGarbage(courseId).pipe(
            Effect.catchAllCause((cause) =>
              Effect.logWarning(
                "publish: garbage collection failed",
                Cause.pretty(cause)
              )
            )
          );
        }

        onStageChange?.("complete");

        return {
          publishedVersionId: commit.id,
          newDraftVersionId: draft.id,
          // What this release did with every Lesson, counted: a headless run
          // sees no publish page, so this is its only report of what the floor
          // announced and what it left behind.
          lessonCounts: {
            ships: position.ships,
            placeholders: position.placeholderLessons.length,
            withheld: position.withheldLessons.length,
          },
        };
      });

      // A Publish is a Job: only the Sidecar runs it (sidecar-context.ts).
      // Its `publish` lane runs one at a time, which is what keeps two from
      // interleaving around the database freeze and the `course.json`
      // receipt — the semaphore this service held is gone with the
      // in-process callers.
      const publish = Effect.fn("publish")(function* (options: PublishOptions) {
        yield* SidecarContext;
        return yield* publishUnlocked(options);
      });

      return {
        ...reads,
        exportVideo,
        batchExport,
        publish,
      };
    }),
  }
) {}
