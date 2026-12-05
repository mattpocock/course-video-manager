import { describe, it, expect } from "vitest";
import { Effect, Layer } from "effect";
import fs from "node:fs";
import path from "node:path";
import { VersionOperationsService } from "@/services/db-version-operations.server";
import { VideoExportService } from "@/services/video-export-service";
import { CoursePublishService } from "@/services/course-publish-service";
import { computeExportHash, toExportClips } from "@/services/export-hash";
import { courseVersions as courseVersionsTable } from "@/db/schema";
import {
  finishedVideosDir,
  setupPublishServiceTests,
  setupPublishableCourse as setup,
  testDb,
} from "./course-publish-service-test-setup";
import {
  honestRenderedDurationInSeconds,
  soundExportDurationProbe,
} from "@/test-utils/fake-video-processing";
import { ANNOUNCE_NOTHING } from "@/packages/course-json";
import { publishStatusOf } from "@cvm/core/services/commit";

setupPublishServiceTests();

describe("CoursePublishService — Commit before export", () => {
  it("leaves every Video's Export Hash untouched across the Commit", async () => {
    // The bundle path is derived from these, and it is computed on the Draft
    // but used on the Commit. The Commit must therefore copy Clip filenames,
    // source timings and order verbatim, and never mutate the Draft.
    const { course, version, run } = await setup();

    const exportHashesFor = (versionId: string) =>
      run(
        Effect.gen(function* () {
          const versionOps = yield* VersionOperationsService;
          const withSections =
            yield* versionOps.getVersionWithSections(versionId);
          return withSections.sections.flatMap((section) =>
            section.lessons.flatMap((lesson) =>
              lesson.videos.map((v) =>
                computeExportHash(toExportClips(v.clips), v.format, [])
              )
            )
          );
        })
      );

    const before = await exportHashesFor(version.id);

    const { publishedVersionId, newDraftVersionId } = await run(
      Effect.gen(function* () {
        const svc = yield* CoursePublishService;
        return yield* svc.publish({
          courseId: course.id,
          versionName: "v1.0",
          versionDescription: "First release",
          includeTodoLessons: true,
          placeholderFloor: ANNOUNCE_NOTHING,
        });
      })
    );

    expect(before).toHaveLength(1);
    expect(before[0]).toBeTruthy();
    // Unchanged on the Draft, which stays put, and carried verbatim into the
    // Commit that was Published.
    expect(newDraftVersionId).toBe(version.id);
    expect(publishedVersionId).not.toBe(version.id);
    expect(await exportHashesFor(version.id)).toEqual(before);
    expect(await exportHashesFor(publishedVersionId)).toEqual(before);
  });

  it("Commits before exporting, so encoding operates on a Commit with its Publish in progress", async () => {
    // The Draft legally accepts Clip, Video and Section writes — and a
    // Video's title is its path inside the bundle. So the Commit has to
    // happen before a single frame is encoded.
    const commitStatesDuringExport: string[][] = [];
    const observingMock = Layer.succeed(VideoExportService, {
      exportVideoClips: (exportOpts: any) =>
        Effect.promise(async () => {
          const rows = await testDb.select().from(courseVersionsTable);
          commitStatesDuringExport.push(
            rows.map((row) => row.commitState).sort()
          );
          const outputPath = path.join(
            finishedVideosDir,
            `${exportOpts.videoId}.mp4`
          );
          fs.writeFileSync(outputPath, "dummy-video-content");
          return {
            outputPath,
            durationInSeconds: honestRenderedDurationInSeconds(exportOpts),
          };
        }),
      getVideoDurationInSeconds: soundExportDurationProbe,
    } as any);

    const { course, run } = await setup({ mockVideoProcessing: observingMock });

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

    expect(commitStatesDuringExport).toEqual([["draft", "pending"]]);
    expect(stages.indexOf("committing")).toBeGreaterThan(-1);
    expect(stages.indexOf("committing")).toBeLessThan(
      stages.indexOf("exporting")
    );
    expect(stages.indexOf("exporting")).toBeLessThan(
      stages.indexOf("uploading")
    );
  });

  it("reports the Commit once it has landed, naming the Commit it made", async () => {
    // The publish Job kind turns this into its `committed` Job Event: from
    // then on, a failure may leave its Publish in progress, to reconcile.
    const { course, run } = await setup();
    const timeline: string[] = [];
    const { publishedVersionId } = await run(
      Effect.gen(function* () {
        const svc = yield* CoursePublishService;
        return yield* svc.publish({
          courseId: course.id,
          versionName: "v1.0",
          versionDescription: "First release",
          includeTodoLessons: true,
          placeholderFloor: ANNOUNCE_NOTHING,
          onStageChange: (stage) => {
            timeline.push(stage);
          },
          onCommitted: ({ commitId }) => {
            timeline.push(`committed ${commitId}`);
          },
        });
      })
    );
    const committedAt = timeline.indexOf(`committed ${publishedVersionId}`);
    expect(timeline.filter((t) => t.startsWith("committed "))).toHaveLength(1);
    expect(committedAt).toBeGreaterThan(timeline.indexOf("committing"));
    expect(committedAt).toBeLessThan(timeline.indexOf("uploading"));
  });

  it("never reports the Commit for a Publish refused at the Commit", async () => {
    const { course, run } = await setup();
    const committed: string[] = [];
    const publishV1 = Effect.gen(function* () {
      const svc = yield* CoursePublishService;
      return yield* svc.publish({
        courseId: course.id,
        versionName: "v1.0.0",
        versionDescription: "d",
        includeTodoLessons: true,
        placeholderFloor: ANNOUNCE_NOTHING,
        onCommitted: ({ commitId }) => {
          committed.push(commitId);
        },
      });
    });
    await run(
      Effect.gen(function* () {
        yield* publishV1;
        // The name is taken now: the Commit refuses the second inside its
        // transaction, so it never got past the Commit.
        yield* publishV1.pipe(Effect.flip);
      })
    );
    expect(committed).toHaveLength(1);
  });

  it("marks the Commit failed when export fails, and the head Publishes again once it exports", async () => {
    let encoderBroken = true;
    const { course, version, run } = await setup({
      renderDurationInSeconds: (render) =>
        encoderBroken
          ? render.requestedDurationInSeconds - 5
          : render.requestedDurationInSeconds,
    });

    const failed = await run(
      Effect.gen(function* () {
        const svc = yield* CoursePublishService;
        let commitId = "";
        yield* svc
          .publish({
            courseId: course.id,
            versionName: "v1.0",
            versionDescription: "First release",
            includeTodoLessons: true,
            placeholderFloor: ANNOUNCE_NOTHING,
            onCommitted: (committed) => {
              commitId = committed.commitId;
            },
          })
          .pipe(Effect.catchTag("PublishValidationError", () => Effect.void));
        const versionOps = yield* VersionOperationsService;
        const commit = yield* versionOps.getCommitById(commitId);
        const versions = yield* versionOps.getCourseVersions(course.id);
        return { commit, versions };
      })
    );

    // The Commit runs first, so a failed export finds a Commit in progress.
    // It is marked failed, never deleted, and the Draft stays where it was.
    expect(publishStatusOf(failed.commit)).toBe("failed");
    expect(failed.versions.map((v) => v.id).sort()).toEqual(
      [version.id, failed.commit.id].sort()
    );

    encoderBroken = false;
    const landed = await run(
      Effect.gen(function* () {
        const svc = yield* CoursePublishService;
        yield* svc.publish({
          courseId: course.id,
          commitId: failed.commit.id,
          includeTodoLessons: true,
          placeholderFloor: ANNOUNCE_NOTHING,
        });
        const versionOps = yield* VersionOperationsService;
        return yield* versionOps.getCommitById(failed.commit.id);
      })
    );
    expect(publishStatusOf(landed)).toBe("landed");
  });
});
