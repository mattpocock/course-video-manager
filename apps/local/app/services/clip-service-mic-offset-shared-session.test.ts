/**
 * A Recording Session is shared by every copy of its Clips (a Commit, a
 * Course duplicate, a Video copy), and its mic offset joins the Export Hash of
 * every one. So an offset change is refused while any Clip of the Session sits
 * in a Version that is not a Draft: the Commit's export must not
 * move under it (issue #2010).
 */
import { onFixtureBranch } from "@/test-utils/fixture-branch";
import { describe, it, expect, beforeAll } from "vitest";
import { Cause, Effect, Exit, Layer } from "effect";
import { eq } from "drizzle-orm";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { handleClipServiceEvent } from "@/services/clip-service-handler";
import * as schema from "@/db/schema";
import { MIC_OFFSET_SHARED_WITH_FROZEN_VERSION_MESSAGE } from "@/services/recording-session-shared-message";
import { clipRecordingSessionRelation } from "@cvm/core/services/clip-recording-session-relation";
import { computeExportHash, toExportClips } from "@/services/export-hash";
import { ActingUser } from "@cvm/core/services/acting-user";

let testDb: TestDb;
beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

const run = <A, E>(effect: Effect.Effect<A, E, any>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(
          ActingUser.test,
          CourseOperationsService.Default,
          VideoOperationsService.Default,
          CommitOperationsService.Default,
          LessonSectionOperationsService.Default,
          ClipOperationsService.Default
        ).pipe(Layer.provide(Layer.succeed(DrizzleService, testDb as any)))
      ) as any
    )
  ) as Promise<A>;

const send = (event: any) =>
  Effect.runPromiseExit(
    handleClipServiceEvent(testDb as any, event).pipe(
      Effect.provide(ActingUser.test)
    )
  );

const exportHashOf = async (videoId: string) =>
  computeExportHash(
    toExportClips(
      (
        await testDb.query.clips.findMany({
          where: eq(schema.clips.videoId, videoId),
          with: {
            recordingSession: clipRecordingSessionRelation,
            layers: true,
          },
        })
      ).map((c) => ({ ...c, overlays: [] }))
    ),
    "landscape",
    []
  );

describe("update-mic-offset on a shared Recording Session", () => {
  it("is refused once a Commit shares the Session, leaving its export alone", async () => {
    await truncateAllTables(testDb);
    const { course, video } = await run(
      Effect.gen(function* () {
        const courseOps = yield* CourseOperationsService;
        const versionOps = yield* CommitOperationsService;
        const lsOps = yield* LessonSectionOperationsService;
        const videoOps = yield* VideoOperationsService;
        const course = yield* courseOps.createCourse({ name: "c" });
        const version = yield* versionOps.createDraft({
          repoId: course.id,
          name: "",
        });
        const [section] = yield* lsOps.createSections({
          commitId: version.id,
          sections: [{ sectionPathWithNumber: "01-intro", sectionNumber: 1 }],
        });
        const [lesson] = yield* lsOps.createLessons(section!.id, [
          { lessonPathWithNumber: "01.01-welcome", lessonNumber: 1 },
        ]);
        const video = yield* videoOps.createVideo(lesson!.id, {
          title: "Problem",
          originalFootagePath: "/rec",
        });
        return { course, video };
      })
    );
    const [session] = await testDb
      .insert(schema.recordingSessions)
      .values({
        videoId: video.id,
        cameraFilePath: "/rec/camera.mkv",
        screenFilePath: "/rec/screen.mkv",
        micFilePath: "/rec/mic.mkv",
        status: "stopped",
      })
      .returning();
    const [draftClip] = await testDb
      .insert(schema.clips)
      .values({
        videoId: video.id,
        videoFilename: "/rec/mic.mkv",
        sourceStartTime: 10,
        sourceEndTime: 20,
        order: "a0",
        text: "",
        scene: "Code",
        recordingSessionId: session!.id,
      })
      .returning();

    // While every Clip of the Session is in a Draft, the offset changes.
    const beforeCommit = await send({
      type: "update-mic-offset",
      clipId: draftClip!.id,
      micOffsetMs: 100,
    });
    expect(Exit.isSuccess(beforeCommit)).toBe(true);

    const { videoIdMappings } = await run(
      onFixtureBranch(
        Effect.gen(function* () {
          const versionOps = yield* CommitOperationsService;
          return yield* versionOps.commitDraft({
            courseId: course.id,
            name: "v1.0.0",
            description: "First release",
          });
        })
      )
    );
    const commitVideoId = videoIdMappings[0]?.newVideoId ?? "";
    const [frozenClip] = await testDb.query.clips.findMany({
      where: eq(schema.clips.videoId, commitVideoId),
    });
    const frozenHashBefore = await exportHashOf(commitVideoId);

    // The guard refuses the edit on the Commit itself...
    const direct = await send({
      type: "update-mic-offset",
      clipId: frozenClip!.id,
      micOffsetMs: 300,
    });
    expect(Exit.isFailure(direct)).toBe(true);
    expect(JSON.stringify(direct)).toMatch(/NotDraftError/);

    // ...and so is the same edit through the Draft's copy of the Clip,
    const viaDraft = await send({
      type: "update-mic-offset",
      clipId: draftClip!.id,
      micOffsetMs: 300,
    });
    if (!Exit.isFailure(viaDraft)) throw new Error("expected a refusal");
    expect((Cause.squash(viaDraft.cause) as Error).message).toBe(
      MIC_OFFSET_SHARED_WITH_FROZEN_VERSION_MESSAGE
    );

    // ...so the Commit's export is unchanged.
    expect(await exportHashOf(commitVideoId)).toBe(frozenHashBefore);
  });
});
