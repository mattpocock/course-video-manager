import { FIXTURE_BRANCH } from "../test-utils/fixture-branch.js";
import { it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { beforeAll, beforeEach, describe, expect } from "vitest";
import * as schema from "../db/schema.js";
import { ActingUser } from "./acting-user.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { RunningJob } from "./running-job.js";
import {
  EditLogService,
  movedByReorder,
  recordEdit,
} from "./edit-log.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";

let testDb: TestDb;
let db: ReturnType<typeof DrizzleService.make>;
let testLayer: Layer.Layer<EditLogService | ActingUser>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  db = DrizzleService.make(testDb);
  testLayer = Layer.merge(
    EditLogService.Default.pipe(
      Layer.provide(Layer.succeed(DrizzleService, db))
    ),
    ActingUser.test
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const one = async <T>(rows: Promise<T[]>) => {
  const [row] = await rows;
  if (row === undefined) throw new Error("the insert returned no row");
  return row;
};

const seedVideo = async () => {
  const course = await one(
    testDb
      .insert(schema.courses)
      .values({ name: "Course", slug: "course" })
      .returning()
  );
  const draft = await one(
    testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: "" })
      .returning()
  );
  const section = await one(
    testDb
      .insert(schema.sections)
      .values({ commitId: draft.id, title: "S", order: 1 })
      .returning()
  );
  const lesson = await one(
    testDb
      .insert(schema.lessons)
      .values({ sectionId: section.id, title: "L", order: 1 })
      .returning()
  );
  const video = await one(
    testDb
      .insert(schema.videos)
      .values({ lessonId: lesson.id, title: "V", originalFootagePath: "" })
      .returning()
  );
  return { courseId: course.id, video };
};

describe("the Edit Log", () => {
  it.effect(
    "records an Edit by the entity's Lineage and Course, as the Acting User",
    () =>
      Effect.gen(function* () {
        const { courseId, video } = yield* Effect.promise(seedVideo);

        yield* recordEdit(db, {
          kind: "video",
          id: video.id,
          action: "update",
        });

        const listed = yield* Effect.flatMap(EditLogService, (log) =>
          log.listEdits({ lineage: video.lineageId })
        );
        expect(listed).toMatchObject([
          {
            user: ActingUser.testUser.name,
            courseId,
            branch: FIXTURE_BRANCH,
            kind: "video",
            lineage: video.lineageId,
            action: "update",
            backfilled: false,
          },
        ]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "an Edit made while a Job runs carries its id; one made outside a Job carries none",
    () =>
      Effect.gen(function* () {
        const { video } = yield* Effect.promise(seedVideo);

        yield* recordEdit(db, {
          kind: "video",
          id: video.id,
          action: "update",
        }).pipe(Effect.provideService(RunningJob, { id: "job-1" }));
        yield* recordEdit(db, {
          kind: "video",
          id: video.id,
          action: "archive",
        });

        const listed = yield* Effect.flatMap(EditLogService, (log) =>
          log.listEdits({ lineage: video.lineageId })
        );
        expect(listed.map(({ action, jobId }) => ({ action, jobId }))).toEqual([
          { action: "archive", jobId: null },
          { action: "update", jobId: "job-1" },
        ]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect(
    "reads an Edit recorded as 'placement' before the Diagram Layout was named as kind diagram-layout",
    () =>
      Effect.gen(function* () {
        const { courseId } = yield* Effect.promise(seedVideo);
        yield* recordEdit(db, {
          kind: "diagram-layout",
          lineage: "goal-lineage",
          courseId,
          action: "update",
        });
        yield* Effect.promise(() =>
          testDb.insert(schema.edits).values({
            userId: ActingUser.testUser.id,
            courseId,
            entityKind: "placement",
            entityLineage: "goal-lineage",
            action: "update",
          })
        );

        const listed = yield* Effect.flatMap(EditLogService, (log) =>
          log.listEdits({ lineage: "goal-lineage" })
        );
        expect(listed.map(({ kind }) => kind)).toEqual([
          "diagram-layout",
          "diagram-layout",
        ]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses UPDATE and DELETE on an Edit", () =>
    Effect.gen(function* () {
      const { video } = yield* Effect.promise(seedVideo);
      yield* recordEdit(db, {
        kind: "video",
        id: video.id,
        action: "create",
      });

      const update = yield* Effect.promise(() =>
        testDb
          .update(schema.edits)
          .set({ action: "delete" })
          .then(
            () => "updated",
            (error: unknown) => String(error)
          )
      );
      const remove = yield* Effect.promise(() =>
        testDb.delete(schema.edits).then(
          () => "deleted",
          (error: unknown) => String(error)
        )
      );

      expect(update).not.toBe("updated");
      expect(remove).not.toBe("deleted");
      const rows = yield* Effect.promise(() =>
        testDb.select().from(schema.edits)
      );
      expect(rows).toMatchObject([{ action: "create" }]);
    }).pipe(Effect.provide(testLayer))
  );
});

describe("movedByReorder", () => {
  const before = new Map([
    ["a", 1],
    ["b", 2],
    ["c", 3],
    ["d", 4],
  ]);
  const after = (ids: string[]) => ids.map((id, i) => ({ id, order: i + 10 }));

  it("names the one entity moved, not the siblings it shifted", () => {
    expect(movedByReorder(before, after(["d", "a", "b", "c"]))).toEqual(["d"]);
    expect(movedByReorder(before, after(["a", "c", "b", "d"]))).toHaveLength(1);
  });

  it("names none when only the numbers change", () => {
    expect(movedByReorder(before, after(["a", "b", "c", "d"]))).toEqual([]);
  });

  it("ignores entities that were not there before", () => {
    expect(movedByReorder(before, after(["x", "a", "b", "c", "d"]))).toEqual(
      []
    );
  });
});
