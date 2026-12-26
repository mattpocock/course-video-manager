import { describe, expect, it } from "vitest";
import { Exit } from "effect";
import { and, eq } from "drizzle-orm";
import * as schema from "../db/schema.js";
import { createBranchOperations } from "./db-branch-operations.server.js";
import {
  commit,
  only,
  run,
  runExit,
  seedCourse,
  testDb,
  useRevertTestDb,
} from "./revert-head-commit-test-harness.js";

useRevertTestDb();

const branches = () => createBranchOperations(testDb);

const videoOnBranch = async (branchId: string, lineageId: string) =>
  only(
    await testDb
      .select({ id: schema.videos.id })
      .from(schema.videos)
      .innerJoin(schema.lessons, eq(schema.lessons.id, schema.videos.lessonId))
      .innerJoin(
        schema.sections,
        eq(schema.sections.id, schema.lessons.sectionId)
      )
      .innerJoin(
        schema.commits,
        eq(schema.commits.id, schema.sections.commitId)
      )
      .where(
        and(
          eq(schema.commits.branchId, branchId),
          eq(schema.commits.commitState, "draft"),
          eq(schema.videos.lineageId, lineageId)
        )
      )
  ).id;

const recordOn = (videoId: string, status: "recording" | "stopped") =>
  testDb
    .insert(schema.recordingSessions)
    .values({
      videoId,
      cameraFilePath: "raw-footage/s/camera.mkv",
      screenFilePath: "raw-footage/s/screen.mkv",
      micFilePath: "raw-footage/s/mic.mkv",
      status,
    })
    .returning()
    .then(only);

const seedWithBranch = async () => {
  const seed = await seedCourse();
  await commit(seed.course.id, "v1");
  const branch = await run(branches().createBranch(seed.course.id, "rework"));
  const video = await videoOnBranch(branch.id, seed.untouched.lineageId);
  return { ...seed, branch, video };
};

const refusalOf = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? JSON.stringify(exit.cause) : "succeeded";

describe("deleting a Branch while one of its Videos is recording", () => {
  it("is refused, and the Branch and its Draft stay", async () => {
    const seed = await seedWithBranch();
    await recordOn(seed.video, "recording");

    const exit = await runExit(
      branches().deleteBranch(seed.course.id, "rework")
    );

    expect(refusalOf(exit)).toContain('"reason":"recording"');
    const branch = await run(branches().getBranch(seed.branch.id));
    expect(branch.state).toBe("open");
    expect(
      await testDb.query.videos.findFirst({
        where: eq(schema.videos.id, seed.video),
      })
    ).toBeDefined();
  });

  it("goes ahead once the Recording Session has stopped, keeping the Recording Session", async () => {
    const seed = await seedWithBranch();
    const session = await recordOn(seed.video, "stopped");

    const deleted = await run(
      branches().deleteBranch(seed.course.id, "rework")
    );

    expect(deleted.state).toBe("deleted");
    expect(
      await testDb.query.recordingSessions.findFirst({
        where: eq(schema.recordingSessions.id, session.id),
      })
    ).toMatchObject({ id: session.id, videoId: null, status: "stopped" });
  });

  it("is not held up by a recording on another Branch's copy of the Video", async () => {
    const seed = await seedWithBranch();
    await recordOn(seed.untouched.id, "recording");

    const deleted = await run(
      branches().deleteBranch(seed.course.id, "rework")
    );

    expect(deleted.state).toBe("deleted");
  });
});
