import { describe, it, expect, vi } from "vitest";
import { writeAlreadyExportedVideo } from "@/test-utils/exported-video-fixture";
import { Cause, Effect, Exit, Layer } from "effect";
import fs from "node:fs";
import path from "node:path";
import { VersionOperationsService } from "@/services/db-version-operations.server";
import { VideoExportService } from "@/services/video-export-service";
import { CoursePublishService } from "@/services/course-publish-service";
import { FFmpegError } from "@/services/ffmpeg-run";
import {
  fakeDropbox,
  finishedVideosDir,
  setupPublishServiceTests,
  setupPublishableCourse as setup,
} from "./course-publish-service-test-setup";
import { ANNOUNCE_NOTHING } from "@/packages/course-json";
import { publishStatusOf as publishStatusOfCommit } from "@cvm/core/services/commit";
import { PublishCommitFailedError } from "./course-publish-errors";

setupPublishServiceTests();

const failedCommitIdOf = (outcome: object): string => {
  if (
    !("errorDetails" in outcome) ||
    !(outcome.errorDetails instanceof PublishCommitFailedError)
  ) {
    throw new Error("expected the Publish to fail");
  }
  return outcome.errorDetails.commitId;
};

const publishStatusOf = (
  run: Awaited<ReturnType<typeof setup>>["run"],
  commitId: string
) =>
  run(
    Effect.flatMap(VersionOperationsService, (versionOps) =>
      versionOps.getCommitById(commitId)
    ).pipe(Effect.map(publishStatusOfCommit))
  );

const republish = (courseId: string, commitId: string) =>
  Effect.flatMap(CoursePublishService, (svc) =>
    svc.publish({
      courseId,
      commitId,
      includeTodoLessons: true,
      placeholderFloor: ANNOUNCE_NOTHING,
    })
  );

describe("CoursePublishService — publish", () => {
  it("auto-exports unexported videos and reports the exporting stage", async () => {
    const { course, exportHash, run } = await setup();

    const stages: string[] = [];
    const result = await run(
      Effect.gen(function* () {
        const svc = yield* CoursePublishService;
        return yield* svc.publish({
          courseId: course.id,
          versionName: "v1.0",
          versionDescription: "First release",
          includeTodoLessons: true,
          placeholderFloor: ANNOUNCE_NOTHING,
          onStageChange: (stage) => {
            stages.push(stage);
          },
        });
      })
    );

    expect(stages).toContain("exporting");
    expect(stages).toContain("uploading");

    const expectedPath = path.join(
      finishedVideosDir,
      `${course.id}-${exportHash}.mp4`
    );
    expect(fs.existsSync(expectedPath)).toBe(true);

    expect(result).toHaveProperty("publishedVersionId");
    expect(result).toHaveProperty("newDraftVersionId");
  });

  it("skips exporting stage when all videos are already exported", async () => {
    const { course, exportHash, run } = await setup();

    writeAlreadyExportedVideo(
      path.join(finishedVideosDir, `${course.id}-${exportHash}.mp4`),
      "data"
    );

    const stages: string[] = [];
    await run(
      Effect.gen(function* () {
        const svc = yield* CoursePublishService;
        yield* svc.publish({
          courseId: course.id,
          versionName: "v1.0",
          versionDescription: "First release",
          includeTodoLessons: true,
          placeholderFloor: ANNOUNCE_NOTHING,
          onStageChange: (stage) => {
            stages.push(stage);
          },
        });
      })
    );

    expect(stages).not.toContain("exporting");
    expect(stages).toContain("uploading");
  });

  it("lands the Commit and leaves the Draft where it was on success", async () => {
    const { course, version, run } = await setup();

    const result = await run(
      Effect.gen(function* () {
        const svc = yield* CoursePublishService;
        const outcome = yield* svc.publish({
          courseId: course.id,
          versionName: "v1.0",
          versionDescription: "First release",
          includeTodoLessons: true,
          placeholderFloor: ANNOUNCE_NOTHING,
        });
        const versionOps = yield* VersionOperationsService;
        const versions = yield* versionOps.getCourseVersions(course.id);
        return { outcome, versions };
      })
    );

    expect(result.versions).toHaveLength(2);
    const published = result.versions.find(
      (v) => v.id === result.outcome.publishedVersionId
    );
    const draft = result.versions.find(
      (v) => v.id === result.outcome.newDraftVersionId
    );
    expect(published).toMatchObject({
      name: "v1.0",
      commitState: "published",
    });
    expect(draft).toMatchObject({ id: version.id, commitState: "draft" });
  });

  it("fails the Publish after one failed in-flight retry of the landing, keeping the Commit to Publish again", async () => {
    const { course, run } = await setup();

    // Make the receipt upload fail persistently by having the fake Dropbox
    // reject uploads to the course.json path.
    let uploadAttempts = 0;
    let receiptRejected = true;
    const originalFetch = fakeDropbox.handleFetch;
    fakeDropbox.cleanup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const urlStr =
          typeof url === "string"
            ? url
            : url instanceof URL
              ? url.toString()
              : url.url;
        if (
          urlStr.includes("/2/files/upload") &&
          !urlStr.includes("session") &&
          init
        ) {
          const rawArg = (init.headers as Record<string, string>)[
            "Dropbox-API-Arg"
          ];
          const apiArg = rawArg ? JSON.parse(rawArg) : {};
          if (
            receiptRejected &&
            apiArg.path?.endsWith("/course.json") &&
            apiArg.mode === "overwrite"
          ) {
            uploadAttempts++;
            return new Response(
              JSON.stringify({ error_summary: "too_many_write_operations/." }),
              { status: 409 }
            );
          }
        }
        return originalFetch(url as any, init);
      })
    );

    const result = await run(
      Effect.gen(function* () {
        const svc = yield* CoursePublishService;
        const outcome = yield* svc
          .publish({
            courseId: course.id,
            versionName: "v1.0",
            versionDescription: "First release",
            includeTodoLessons: false,
            placeholderFloor: ANNOUNCE_NOTHING,
          })
          .pipe(
            Effect.catchTag("PublishCommitFailedError", (error) =>
              Effect.succeed({ error: true as const, errorDetails: error })
            )
          );
        const versionOps = yield* VersionOperationsService;
        const versions = yield* versionOps.getCourseVersions(course.id);
        return { outcome, versions };
      })
    );

    expect(result.outcome).toMatchObject({
      error: true,
      errorDetails: { reason: "sync_failed" },
    });
    // `sync_failed` alone does not say WHAT failed. The author has to be able
    // to read the cause off the error the CLI prints.
    expect((result.outcome as any).errorDetails.message).toContain(
      "too_many_write_operations"
    );
    // The retry schedule retries the receipt upload (with internal retries
    // for transient errors), then the outer publish retries the whole sync.
    const commitId = failedCommitIdOf(result.outcome);
    expect(await publishStatusOf(run, commitId)).toBe("failed");
    expect(result.versions).toHaveLength(2);

    receiptRejected = false;
    await run(republish(course.id, commitId));
    expect(await publishStatusOf(run, commitId)).toBe("landed");
  });

  it("fails at once on missing assets, naming the missing videos, and keeps the Commit to Publish again", async () => {
    const { course, version, video, exportHash, run } = await setup();

    writeAlreadyExportedVideo(
      path.join(finishedVideosDir, `${course.id}-${exportHash}.mp4`),
      "data"
    );

    const result = await run(
      Effect.gen(function* () {
        const svc = yield* CoursePublishService;
        const outcome = yield* svc
          .publish({
            courseId: course.id,
            versionName: "v1.0",
            versionDescription: "First release",
            includeTodoLessons: true,
            placeholderFloor: ANNOUNCE_NOTHING,
            onStageChange: (stage) => {
              if (stage === "uploading") {
                fs.rmSync(
                  path.join(finishedVideosDir, `${course.id}-${exportHash}.mp4`)
                );
              }
            },
          })
          .pipe(
            Effect.catchTag("PublishCommitFailedError", (error) =>
              Effect.succeed({ error: true as const, errorDetails: error })
            )
          );
        const versionOps = yield* VersionOperationsService;
        const versions = yield* versionOps.getCourseVersions(course.id);
        return { outcome, versions };
      })
    );

    expect(result.outcome).toMatchObject({
      error: true,
      errorDetails: {
        reason: "missing_assets",
        missingVideoIds: [expect.not.stringContaining(video.id)],
      },
    });
    const commitId = failedCommitIdOf(result.outcome);
    expect(await publishStatusOf(run, commitId)).toBe("failed");
    expect(result.versions.map((v) => v.id)).toContain(version.id);
    expect(result.versions).toHaveLength(2);

    await run(republish(course.id, commitId));
    expect(await publishStatusOf(run, commitId)).toBe("landed");
  });

  it("emits per-video export events and upload progress during publish", async () => {
    const { course, video, run, exportedVideoIdOf } = await setup();

    const events: Array<{ event: string; data: any }> = [];
    await run(
      Effect.gen(function* () {
        const svc = yield* CoursePublishService;
        yield* svc.publish({
          courseId: course.id,
          versionName: "v1.0",
          versionDescription: "First release",
          includeTodoLessons: true,
          placeholderFloor: ANNOUNCE_NOTHING,
          onDetailEvent: (e) => {
            events.push({ event: e.event, data: e.data });
          },
        });
      })
    );

    const videoId = exportedVideoIdOf(video.id);
    const videosEvent = events.find((e) => e.event === "videos");
    expect(videosEvent?.data.videos).toEqual([
      {
        id: videoId,
        title: expect.stringMatching(/\/Problem$/),
      },
    ]);

    const stages = events
      .filter((e) => e.event === "stage" && e.data.videoId === videoId)
      .map((e) => e.data.stage);
    expect(stages).toEqual([
      "queued",
      "concatenating-clips",
      "normalizing-audio",
    ]);

    expect(
      events.some((e) => e.event === "complete" && e.data.videoId === videoId)
    ).toBe(true);

    // Real ffmpeg percentages ride alongside the stages, keyed by videoId.
    const percents = events
      .filter((e) => e.event === "video-progress" && e.data.videoId === videoId)
      .map((e) => ({ stage: e.data.stage, percent: e.data.percent }));
    expect(percents).toEqual([
      { stage: "concatenating-clips", percent: 50 },
      { stage: "concatenating-clips", percent: 99 },
      { stage: "normalizing-audio", percent: 50 },
    ]);

    // The landing's per-lesson upload percentage flows through too.
    const progressEvents = events.filter((e) => e.event === "progress");
    expect(progressEvents.length).toBeGreaterThan(0);
    expect(progressEvents.at(-1)?.data.percentage).toBe(100);
  });

  it("emits a per-video error event and still fails with PublishValidationError", async () => {
    const failingMock = Layer.succeed(VideoExportService, {
      exportVideoClips: () =>
        Effect.fail(
          new FFmpegError({ cause: null, message: "ffmpeg crashed" })
        ),
    } as any);
    const { course, video, run, exportedVideoIdOf } = await setup({
      mockVideoProcessing: failingMock,
    });

    const events: Array<{ event: string; data: any }> = [];
    const result = await run(
      Effect.gen(function* () {
        const svc = yield* CoursePublishService;
        return yield* svc
          .publish({
            courseId: course.id,
            versionName: "v1.0",
            versionDescription: "First release",
            includeTodoLessons: true,
            placeholderFloor: ANNOUNCE_NOTHING,
            onDetailEvent: (e) => {
              events.push({ event: e.event, data: e.data });
            },
          })
          .pipe(
            Effect.catchTag("PublishValidationError", (e) =>
              Effect.succeed({
                error: true as const,
                failedExportVideoIds: e.failedExportVideoIds,
              })
            )
          );
      })
    );

    const videoId = exportedVideoIdOf(video.id);
    const errorEvent = events.find((e) => e.event === "error");
    expect(errorEvent?.data.videoId).toBe(videoId);
    expect(typeof errorEvent?.data.message).toBe("string");
    expect(result).toHaveProperty("error", true);
    expect((result as any).failedExportVideoIds).toContain(videoId);
  });

  it("refuses before any encoding when a Dropbox credential is missing", async () => {
    const { course, exportHash, run } = await setup({
      unsetConfig: ["DROPBOX_APP_KEY"],
    });

    const result = await run(
      Effect.gen(function* () {
        const svc = yield* CoursePublishService;
        const exit = yield* Effect.exit(
          svc.publish({
            courseId: course.id,
            versionName: "v1.0",
            versionDescription: "First release",
            includeTodoLessons: true,
            placeholderFloor: ANNOUNCE_NOTHING,
          })
        );
        const versionOps = yield* VersionOperationsService;
        const versions = yield* versionOps.getCourseVersions(course.id);
        return { exit, versions };
      })
    );

    expect(Exit.isFailure(result.exit)).toBe(true);
    // The failure NAMES the variable, so the fix is one line of `.env`.
    expect(
      Cause.pretty((result.exit as Exit.Failure<any, any>).cause)
    ).toContain("DROPBOX_APP_KEY");
    // Nothing was encoded: the GPU never ran.
    expect(
      fs.existsSync(
        path.join(finishedVideosDir, `${course.id}-${exportHash}.mp4`)
      )
    ).toBe(false);
    // And nothing was Committed: the Draft is untouched.
    expect(result.versions).toHaveLength(1);
    expect(result.versions[0]).toMatchObject({ commitState: "draft" });
  });
});
