import { landOnMain, onFixtureBranch } from "@/test-utils/fixture-branch";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NodeContext } from "@effect/platform-node";
import { Effect, Either, Layer } from "effect";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import * as schema from "@/db/schema";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { DrizzleService } from "@cvm/core/services/drizzle-service.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { assertUnder } from "./assert-under";
import {
  videoFileExists,
  videoFileRowPath,
  writeVideoFile,
} from "./video-files";
import { deleteVideoFileByName } from "./video-file-delete.server";
import { ActingUser } from "@cvm/core/services/acting-user";

let testDb: TestDb;
type Services =
  CommitOperationsService | VideoOperationsService | NodeContext.NodeContext;
let layer: Layer.Layer<Services>;
const run = <A, E>(eff: Effect.Effect<A, E, Services | ActingUser>) =>
  Effect.runPromise(
    eff.pipe(Effect.provide(Layer.merge(layer, ActingUser.test)))
  );

const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "file-delete-"));

beforeAll(async () => {
  vi.stubEnv("STORAGE_ROOTS", storageRoot);
  ({ testDb } = await createTestDb());
  const drizzle = Layer.succeed(DrizzleService, DrizzleService.make(testDb));
  layer = Layer.mergeAll(
    CommitOperationsService.Default,
    VideoOperationsService.Default
  ).pipe(Layer.provide(drizzle), Layer.merge(NodeContext.layer));
});

afterAll(() => {
  vi.unstubAllEnvs();
  const tempRoot = assertUnder(os.tmpdir(), storageRoot);
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row");
  return row;
};

const seedDraftVideoWithThumbnailFiles = async () => {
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
      .values({ sectionId: section.id, title: "01.01-welcome", order: 1 })
      .returning()
  );
  const video = only(
    await testDb
      .insert(schema.videos)
      .values({
        lessonId: lesson.id,
        title: "welcome",
        originalFootagePath: "",
      })
      .returning()
  );
  const write = async (name: string) => {
    await run(writeVideoFile(video.lineageId, name, `bytes of ${name}`));
    return videoFileRowPath(video.lineageId, name);
  };
  await write("notes.md");
  await testDb.insert(schema.thumbnails).values({
    videoId: video.id,
    filePath: await write("thumbnail-t.png"),
    layers: {
      backgroundPhoto: {
        filePath: await write("thumbnail-t-bg.png"),
        horizontalPosition: 0,
      },
      diagram: null,
      cutout: null,
    },
  });
  return { course, video };
};

const commit = async (courseId: string, name: string) => {
  const { commit: made } = await run(
    onFixtureBranch(
      Effect.flatMap(CommitOperationsService, (ops) =>
        ops.commitDraft({ courseId, name, description: "" })
      )
    )
  );
  await landOnMain(testDb, courseId, made.id);
  return made;
};

const deleteByName = (lineageId: string, relativePath: string) =>
  run(Effect.either(deleteVideoFileByName(lineageId, relativePath)));

const exists = (lineageId: string, relativePath: string) =>
  run(videoFileExists(lineageId, relativePath));

describe("deleteVideoFileByName: a Commit's files are never deleted out from under it (#2999)", () => {
  it("refuses a file a Commit's Thumbnail uses, naming the Commit, and keeps it", async () => {
    const { course, video } = await seedDraftVideoWithThumbnailFiles();
    const committed = await commit(course.id, "first cut");

    const result = await deleteByName(video.lineageId, "thumbnail-t.png");

    expect(Either.isLeft(result)).toBe(true);
    if (Either.isLeft(result)) {
      expect(result.left).toMatchObject({
        _tag: "VideoFileInCommitError",
        path: "thumbnail-t.png",
        commitId: committed.id,
        commitName: "first cut",
      });
      expect(result.left.message).toContain('Commit "first cut"');
    }
    expect(await exists(video.lineageId, "thumbnail-t.png")).toBe(true);
  });

  it("refuses a layer's file too, however the path is spelt", async () => {
    const { course, video } = await seedDraftVideoWithThumbnailFiles();
    await commit(course.id, "first cut");

    const result = await deleteByName(video.lineageId, "./thumbnail-t-bg.png");

    expect(Either.isLeft(result)).toBe(true);
    expect(await exists(video.lineageId, "thumbnail-t-bg.png")).toBe(true);
  });

  it("names the newest Commit, and how many others use it", async () => {
    const { course, video } = await seedDraftVideoWithThumbnailFiles();
    await commit(course.id, "first cut");
    await commit(course.id, "second cut");

    const result = await deleteByName(video.lineageId, "thumbnail-t.png");

    expect(Either.isLeft(result)).toBe(true);
    if (Either.isLeft(result)) {
      expect(result.left.message).toBe(
        'Can\'t delete "thumbnail-t.png": Commit "second cut" uses it (and 1 other Commit). A Commit\'s files are kept.'
      );
    }
  });

  it("deletes a file only the Draft uses", async () => {
    const { video } = await seedDraftVideoWithThumbnailFiles();

    const result = await deleteByName(video.lineageId, "thumbnail-t.png");

    expect(Either.isRight(result)).toBe(true);
    expect(await exists(video.lineageId, "thumbnail-t.png")).toBe(false);
  });

  it("deletes a file nothing uses, even with Commits", async () => {
    const { course, video } = await seedDraftVideoWithThumbnailFiles();
    await commit(course.id, "first cut");

    const result = await deleteByName(video.lineageId, "notes.md");

    expect(Either.isRight(result)).toBe(true);
    expect(await exists(video.lineageId, "notes.md")).toBe(false);
  });
});
