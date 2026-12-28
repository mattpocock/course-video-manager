import { describe, it, expect } from "vitest";
import { Effect, Layer } from "effect";
import { ActingUser } from "@cvm/core/services/acting-user";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { eq } from "drizzle-orm";
import { CoursePublishService } from "@/services/course-publish-service";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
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
    Effect.flatMap(CommitOperationsService, (ops) =>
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
  it("releases the merged Revert as the head, re-uploading nothing an earlier release landed", async () => {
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

    const { changeRequest } = await run(
      Effect.flatMap(CommitOperationsService, (ops) => ops.revertCommit(bad.id))
    );
    const merged = await Effect.runPromise(
      Effect.flatMap(BranchOperationsService, (ops) =>
        ops.mergeChangeRequest(changeRequest.id)
      ).pipe(
        Effect.provide(
          Layer.merge(
            BranchOperationsService.Default.pipe(
              Layer.provide(
                Layer.succeed(DrizzleService, DrizzleService.make(testDb))
              )
            ),
            ActingUser.test
          )
        )
      )
    );
    const head = merged.mergeCommit ?? "";
    const result = await publishCommit(run, course.id, head);

    expect(result.commitId).toBe(head);
    expect(receiptManifest().courseVersionId).toBe(head);
    expect(JSON.stringify(receiptManifest())).not.toContain("A bad edit");
    expect(videoUploadCount()).toBe(uploadsBefore);
  });
});
