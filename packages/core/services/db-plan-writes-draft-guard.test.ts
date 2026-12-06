import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Either, Layer } from "effect";
import { eq } from "drizzle-orm";
import { BeatOperationsService } from "./db-beat-operations.server.js";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { ClipMockupOperationsService } from "./db-clip-mockup-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import * as schema from "../db/schema.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";

let testDb: TestDb;
let testLayer: Layer.Layer<
  BeatOperationsService | CommitOperationsService | ClipMockupOperationsService
>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = Layer.mergeAll(
    BeatOperationsService.Default,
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
        .insert(schema.courseVersions)
        .values({ repoId: course.id, name: "" })
        .returning()
    );
    const section = only(
      await testDb
        .insert(schema.sections)
        .values({ repoVersionId: draft.id, title: "01-intro", order: 1 })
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

const hasChanges = (draftId: string) =>
  Effect.promise(async () => {
    const row = await testDb.query.courseVersions.findFirst({
      where: (v, { eq }) => eq(v.id, draftId),
    });
    return row?.hasChanges;
  });

const clearChanges = (draftId: string) =>
  Effect.promise(() =>
    testDb
      .update(schema.courseVersions)
      .set({ hasChanges: false })
      .where(eq(schema.courseVersions.id, draftId))
  );

describe("Beat writes and the Draft guard", () => {
  it.effect("each Beat write marks the Draft changed", () =>
    Effect.gen(function* () {
      const { draft, video } = yield* seed();
      const beats = yield* BeatOperationsService;

      yield* clearChanges(draft.id);
      const beat = yield* beats.createBeat(video.id);
      expect(yield* hasChanges(draft.id)).toBe(true);

      yield* clearChanges(draft.id);
      yield* beats.moveBeat(beat.id, video.id, null);
      expect(yield* hasChanges(draft.id)).toBe(true);

      yield* clearChanges(draft.id);
      yield* beats.deleteBeat(beat.id);
      expect(yield* hasChanges(draft.id)).toBe(true);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses a new Beat on a Commit's Video", () =>
    Effect.gen(function* () {
      const { course, video } = yield* seed();
      const commits = yield* CommitOperationsService;
      yield* commits.commitDraft({
        courseId: course.id,
        name: "v1",
        description: "",
      });
      const committed = only(
        yield* Effect.promise(() =>
          testDb.query.videos.findMany({
            where: (v, { and, eq, ne }) =>
              and(eq(v.lineageId, video.lineageId), ne(v.id, video.id)),
          })
        )
      );
      const beats = yield* BeatOperationsService;

      const result = yield* beats.createBeat(committed.id).pipe(Effect.either);

      expect(Either.isLeft(result) && result.left._tag).toBe(
        "VersionNotDraftError"
      );
    }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "a Beat edited after the head Commit makes a Revert refuse with uncommitted-changes",
    () =>
      Effect.gen(function* () {
        const { course, video } = yield* seed();
        const beats = yield* BeatOperationsService;
        const commits = yield* CommitOperationsService;
        const beat = yield* beats.createBeat(video.id, undefined, null, "Beat");
        yield* commits.commitDraft({
          courseId: course.id,
          name: "v1",
          description: "",
        });
        yield* beats.createBeat(video.id, undefined, null, "Second");
        yield* commits.commitDraft({
          courseId: course.id,
          name: "v2",
          description: "",
        });

        yield* beats.renameBeat(beat.id, "Beat, renamed", beat.rev);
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
