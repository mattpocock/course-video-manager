import { describe, it, expect } from "vitest";
import { Effect } from "effect";
import { eq } from "drizzle-orm";
import { CoursePublishService } from "@/services/course-publish-service";
import { VersionOperationsService } from "@/services/db-version-operations.server";
import { videos as videosTable } from "@/db/schema";
import {
  receiptManifest,
  setupPublishServiceTests,
  setupPublishableCourse as setup,
  testDb,
  videoUploadCount,
} from "./course-publish-service-test-setup";
import { ANNOUNCE_NOTHING } from "@/packages/course-json";

setupPublishServiceTests();

type Run = Awaited<ReturnType<typeof setup>>["run"];

const commitDraft = (run: Run, courseId: string, name: string) =>
  run(
    Effect.flatMap(VersionOperationsService, (ops) =>
      ops.commitDraft({ courseId, name, description: "" })
    )
  ).then(({ commit }) => commit);

const publishCommit = (run: Run, courseId: string, commitId: string) =>
  run(
    Effect.flatMap(CoursePublishService, (svc) =>
      svc.publish({
        courseId,
        commitId,
        includeTodoLessons: true,
        placeholderFloor: ANNOUNCE_NOTHING,
      })
    )
  );

describe("Publishing a Revert", () => {
  it("releases the Revert as the head, re-uploading nothing an earlier release landed", async () => {
    const { course, video, run } = await setup();
    const first = await commitDraft(run, course.id, "v1.0.0");
    await publishCommit(run, course.id, first.id);
    await testDb
      .update(videosTable)
      .set({ description: "A bad edit" })
      .where(eq(videosTable.id, video.id));
    const bad = await commitDraft(run, course.id, "v1.0.1");
    await publishCommit(run, course.id, bad.id);
    expect(JSON.stringify(receiptManifest())).toContain("A bad edit");
    const uploadsBefore = videoUploadCount();

    const { commit: revert } = await run(
      Effect.flatMap(VersionOperationsService, (ops) =>
        ops.revertHeadCommit({ courseId: course.id, commitId: bad.id })
      )
    );
    const result = await publishCommit(run, course.id, revert.id);

    expect(result.publishedVersionId).toBe(revert.id);
    expect(receiptManifest().courseVersionId).toBe(revert.id);
    expect(JSON.stringify(receiptManifest())).not.toContain("A bad edit");
    expect(videoUploadCount()).toBe(uploadsBefore);
  });
});
