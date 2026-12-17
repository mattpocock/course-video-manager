import { Effect, Layer } from "effect";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { ActingUser } from "@cvm/core/services/acting-user";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import {
  buildWriteLayer,
  makeRun,
  ndjson,
  seedWrite,
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let s: WriteSeed;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  run = makeRun(buildWriteLayer(testDb));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
});

const editLog = async (kind: string) =>
  ndjson((await run(["edit-log"])).stdout).filter(
    (edit) =>
      typeof edit === "object" &&
      edit !== null &&
      "kind" in edit &&
      edit.kind === kind
  );

describe("cvm edit-log covers the writes outside the Draft's tree", () => {
  it("shows a Clip Mockup Comment by the Acting User, in its Video's Course", async () => {
    const mockup = await testDb
      .insert(schema.clipMockups)
      .values({
        videoId: s.lessonVideoId,
        line: "Here's the problem.",
        imagePath: "a.png",
        order: "a0",
      })
      .returning()
      .then(([row]) => row?.id ?? "");
    const added = await run([
      "clip-mockup-comment",
      "add",
      "--clip-mockup",
      mockup,
      "--body",
      "Say this slower.",
    ]);
    expect(added.exitCode).toBe(0);

    expect(await editLog("clip-mockup-comment")).toEqual([
      expect.objectContaining({
        user: "matt/legacy",
        courseId: s.courseId,
        action: "create",
      }),
    ]);
  });

  it("shows a Pitch update by the Acting User, with no Course", async () => {
    const updated = await run([
      "pitch",
      "update",
      "--title",
      "Sharper",
      s.pitchActiveId,
    ]);
    expect(updated.exitCode).toBe(0);

    expect(await editLog("pitch")).toEqual([
      expect.objectContaining({
        user: "matt/legacy",
        courseId: null,
        lineage: s.pitchActiveId,
        action: "update",
      }),
    ]);
  });

  it("shows a Course rename by the Acting User", async () => {
    await Effect.runPromise(
      Effect.flatMap(CourseOperationsService, (courses) =>
        courses.updateCourseName({ repoId: s.courseId, name: "Beta" })
      ).pipe(
        Effect.provide(
          Layer.merge(
            CourseOperationsService.Default.pipe(
              Layer.provide(
                Layer.succeed(DrizzleService, DrizzleService.make(testDb))
              )
            ),
            ActingUser.matt
          )
        )
      )
    );

    expect(await editLog("course")).toEqual([
      expect.objectContaining({
        user: ActingUser.mattUser.name,
        courseId: s.courseId,
        lineage: s.courseId,
        action: "update",
      }),
    ]);
  });
});
