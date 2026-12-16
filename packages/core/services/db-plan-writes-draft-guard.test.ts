import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Either, Layer } from "effect";
import { eq } from "drizzle-orm";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { ClipMockupOperationsService } from "./db-clip-mockup-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import * as schema from "../db/schema.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
let testLayer: Layer.Layer<
  CommitOperationsService | ClipMockupOperationsService | ActingUser
>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = Layer.mergeAll(
    ActingUser.test,
    CommitOperationsService.Default,
    ClipMockupOperationsService.Default
  ).pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row");
  return row;
};

const seed = () =>
  Effect.promise(async () => {
    const course = only(
      await testDb.insert(schema.courses).values({ name: "Course" }).returning()
    );
    const draft = only(
      await testDb
        .insert(schema.commits)
        .values({ repoId: course.id, name: "" })
        .returning()
    );
    const section = only(
      await testDb
        .insert(schema.sections)
        .values({ commitId: draft.id, title: "01-intro", order: 1 })
        .returning()
    );
    const lesson = only(
      await testDb
        .insert(schema.lessons)
        .values({ sectionId: section.id, order: 1, title: "Lesson" })
        .returning()
    );
    const video = only(
      await testDb
        .insert(schema.videos)
        .values({ lessonId: lesson.id, title: "v", originalFootagePath: "/f" })
        .returning()
    );
    return { course, draft, video };
  });

describe("Clip Mockup writes and the Draft guard", () => {
  it.effect(
    "a Clip Mockup edited after the head Commit makes a Revert refuse with uncommitted-changes",
    () =>
      Effect.gen(function* () {
        const { course, video } = yield* seed();
        const commits = yield* CommitOperationsService;
        const chapter = only(
          yield* Effect.promise(() =>
            testDb
              .insert(schema.chapters)
              .values({ videoId: video.id, name: "Intro", order: "a0" })
              .returning()
          )
        );
        const mockup = only(
          yield* Effect.promise(() =>
            testDb
              .insert(schema.clipMockups)
              .values({
                videoId: video.id,
                chapterId: chapter.id,
                line: "Hi",
                imagePath: "a.png",
                order: "a0",
              })
              .returning()
          )
        );
        yield* commits.commitDraft({
          courseId: course.id,
          name: "v1",
          description: "",
        });
        yield* Effect.promise(() =>
          testDb
            .update(schema.chapters)
            .set({ name: "Opening" })
            .where(eq(schema.chapters.id, chapter.id))
        );
        yield* commits.commitDraft({
          courseId: course.id,
          name: "v2",
          description: "",
        });

        const mockups = yield* ClipMockupOperationsService;
        yield* mockups.updateClipMockups([
          { id: mockup.id, expectedRev: "unchecked", say: { line: "Hello" } },
        ]);
        const result = yield* commits
          .revertHeadCommit({ courseId: course.id })
          .pipe(Effect.either);

        expect(
          Either.isLeft(result) &&
            result.left._tag === "RevertRefusedError" &&
            result.left.reason
        ).toBe("uncommitted-changes");
      }).pipe(Effect.provide(testLayer))
  );
});
