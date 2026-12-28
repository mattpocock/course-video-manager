import { onFixtureBranch } from "../test-utils/fixture-branch.js";
import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { Effect, Layer } from "effect";
import { ActingUser } from "./acting-user.js";
import { sql } from "drizzle-orm";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";

let testDb: TestDb;
let testLayer: Layer.Layer<CommitOperationsService>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = CommitOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, testDb as any))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const OVERLAY = sql.raw(`"course-video-manager_overlay"`);

afterEach(async () => {
  await testDb.execute(
    sql`DROP TRIGGER IF EXISTS swallow_insert ON ${OVERLAY}`
  );
});

/**
 * Stands in for a copy-path bug at the database: from now on every Overlay
 * insert is silently dropped, exactly as if the copy had forgotten the table.
 */
const loseEveryOverlayInsert = async () => {
  await testDb.execute(
    sql`CREATE OR REPLACE FUNCTION swallow_row() RETURNS trigger AS $$ BEGIN RETURN NULL; END $$ LANGUAGE plpgsql`
  );
  await testDb.execute(
    sql`CREATE TRIGGER swallow_insert BEFORE INSERT ON ${OVERLAY} FOR EACH ROW EXECUTE FUNCTION swallow_row()`
  );
};

describe("Commit refuses a copy that leaves a table short", () => {
  it("fails with CommitCopyIncompleteError and rolls the whole Commit back", async () => {
    const [course] = await testDb
      .insert(schema.courses)
      .values({ name: "Course" })
      .returning();
    const [version] = await testDb
      .insert(schema.commits)
      .values({ repoId: course!.id, name: "v1" })
      .returning();
    const [section] = await testDb
      .insert(schema.sections)
      .values({ commitId: version!.id, title: "S", order: 1 })
      .returning();
    const [lesson] = await testDb
      .insert(schema.lessons)
      .values({ sectionId: section!.id, title: "L", order: 1 })
      .returning();
    const [video] = await testDb
      .insert(schema.videos)
      .values({
        lessonId: lesson!.id,
        title: "v.mp4",
        originalFootagePath: "/f",
      })
      .returning();
    const [clip] = await testDb
      .insert(schema.clips)
      .values({
        videoId: video!.id,
        videoFilename: "take.mp4",
        sourceStartTime: 0,
        sourceEndTime: 5,
        order: "a0",
        text: "",
      })
      .returning();
    await testDb.insert(schema.overlays).values({
      clipId: clip!.id,
      at: 0,
      durationInSeconds: 2,
      title: "Term",
      description: "Definition",
    });
    await loseEveryOverlayInsert();

    const error = await Effect.runPromise(
      Effect.gen(function* () {
        const versionOps = yield* CommitOperationsService;
        return yield* onFixtureBranch(
          versionOps.commitDraft({
            courseId: course!.id,
            name: "v1",
            description: "",
          })
        );
      }).pipe(
        Effect.flip,
        Effect.provide(Layer.merge(testLayer, ActingUser.test))
      )
    );

    expect(error).toMatchObject({
      _tag: "CommitCopyIncompleteError",
      table: "overlay",
      sourceCount: 1,
      copyCount: 0,
    });
    expect(error.message).toContain('"overlay"');
    // Rolled back: still one Version, still a Draft, nothing copied.
    const versions = await testDb.query.commits.findMany();
    expect(versions.map((v) => [v.id, v.commitState, v.name])).toEqual([
      [version!.id, "draft", "v1"],
    ]);
    expect(await testDb.query.clips.findMany()).toHaveLength(1);
  });
});
