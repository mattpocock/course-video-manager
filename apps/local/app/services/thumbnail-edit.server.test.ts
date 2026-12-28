import { landOnMain, onFixtureBranch } from "@/test-utils/fixture-branch";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NodeContext } from "@effect/platform-node";
import { Effect, Layer, Schema } from "effect";
import { and, eq, isNull } from "drizzle-orm";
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
import { ThumbnailOperationsService } from "@/services/db-thumbnail-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { assertUnder } from "./assert-under";
import {
  locateStoredVideoFile,
  videoFileRowPath,
  writeVideoFile,
} from "./video-files";
import { saveThumbnailEdit, type ThumbnailEdit } from "./thumbnail-edit.server";
import { ActingUser } from "@cvm/core/services/acting-user";

let testDb: TestDb;
type Services =
  | CommitOperationsService
  | ThumbnailOperationsService
  | VideoOperationsService
  | NodeContext.NodeContext;
let layer: Layer.Layer<Services | ActingUser>;
const run = <A, E>(eff: Effect.Effect<A, E, Services | ActingUser>) =>
  Effect.runPromise(eff.pipe(Effect.provide(layer)));

const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "thumb-edit-"));

beforeAll(async () => {
  vi.stubEnv("STORAGE_ROOTS", storageRoot);
  ({ testDb } = await createTestDb());
  const drizzle = Layer.succeed(DrizzleService, DrizzleService.make(testDb));
  layer = Layer.mergeAll(
    ActingUser.test,
    CommitOperationsService.Default,
    ThumbnailOperationsService.Default,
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

const bytes = (text: string) => new TextEncoder().encode(text);

const imageAt = (stored: string | null | undefined) => {
  const file = stored ? locateStoredVideoFile(stored) : null;
  return file ? fs.readFileSync(file, "utf8") : null;
};

const LayerFile = Schema.NullOr(Schema.Struct({ filePath: Schema.String }));
const readLayers = Schema.decodeUnknownSync(
  Schema.Struct({
    backgroundPhoto: Schema.Struct({ filePath: Schema.String }),
    diagram: LayerFile,
    cutout: LayerFile,
  })
);

const imagesOf = (row: { filePath: string | null; layers: unknown }) => {
  const layers = readLayers(row.layers);
  return {
    composite: imageAt(row.filePath),
    background: imageAt(layers.backgroundPhoto.filePath),
    diagram: imageAt(layers.diagram?.filePath),
    cutout: imageAt(layers.cutout?.filePath),
  };
};

const seedDraftThumbnail = async () => {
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
  const write = async (name: string, contents: string) => {
    await run(writeVideoFile(video.lineageId, name, contents));
    return videoFileRowPath(video.lineageId, name);
  };
  const thumbnail = only(
    await testDb
      .insert(schema.thumbnails)
      .values({
        videoId: video.id,
        filePath: await write("thumbnail-t.png", "v1 composite"),
        layers: {
          backgroundPhoto: {
            filePath: await write("thumbnail-t-bg.png", "v1 background"),
            horizontalPosition: 0,
          },
          diagram: {
            filePath: await write("thumbnail-t-diagram.png", "v1 diagram"),
            horizontalPosition: 50,
          },
          cutout: {
            filePath: await write("thumbnail-t-cutout.png", "v1 cutout"),
            horizontalPosition: 50,
          },
        },
      })
      .returning()
  );
  return { course, video, thumbnail };
};

const V1 = {
  composite: "v1 composite",
  background: "v1 background",
  diagram: "v1 diagram",
  cutout: "v1 cutout",
};

const edit = (thumbnailId: string, overrides: Partial<ThumbnailEdit> = {}) =>
  run(
    saveThumbnailEdit(thumbnailId, {
      composite: bytes("v2 composite"),
      backgroundPhoto: bytes("v2 background"),
      diagram: { bytes: bytes("v2 diagram"), position: 40 },
      cutout: { bytes: bytes("v2 cutout"), position: 60 },
      thumbnailDiagram: null,
      diagramSources: [],
      ...overrides,
    }).pipe(Effect.provide(ActingUser.test))
  );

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

const thumbnailsIn = async (commitId: string, lineageId: string) => {
  const rows = await testDb
    .select({ thumbnail: schema.thumbnails })
    .from(schema.thumbnails)
    .innerJoin(schema.videos, eq(schema.videos.id, schema.thumbnails.videoId))
    .innerJoin(schema.lessons, eq(schema.lessons.id, schema.videos.lessonId))
    .innerJoin(
      schema.sections,
      eq(schema.sections.id, schema.lessons.sectionId)
    )
    .where(
      and(
        eq(schema.sections.commitId, commitId),
        eq(schema.videos.lineageId, lineageId),
        isNull(schema.thumbnails.archivedAt)
      )
    );
  return rows.map((r) => r.thumbnail);
};

describe("Editing a Thumbnail", () => {
  it("writes the edit to the Draft's Thumbnail", async () => {
    const { thumbnail } = await seedDraftThumbnail();

    const updated = await edit(thumbnail.id);

    expect(imagesOf(updated)).toEqual({
      composite: "v2 composite",
      background: "v2 background",
      diagram: "v2 diagram",
      cutout: "v2 cutout",
    });
  });

  it("leaves every image of a Commit's copy as the Commit had it", async () => {
    const { course, video, thumbnail } = await seedDraftThumbnail();
    const v1 = await commit(course.id, "v1");

    await edit(thumbnail.id);

    const copy = only(await thumbnailsIn(v1.id, video.lineageId));
    expect(imagesOf(copy)).toEqual(V1);
  });

  it("keeps a Commit's diagram and Cutout when the edit removes them", async () => {
    const { course, video, thumbnail } = await seedDraftThumbnail();
    const v1 = await commit(course.id, "v1");

    const updated = await edit(thumbnail.id, { diagram: null, cutout: null });

    expect(readLayers(updated.layers)).toMatchObject({
      diagram: null,
      cutout: null,
    });
    const copy = only(await thumbnailsIn(v1.id, video.lineageId));
    expect(imagesOf(copy)).toEqual(V1);
  });

  it("gives each edit its own files, so an earlier Commit keeps its image after a second edit", async () => {
    const { course, video, thumbnail } = await seedDraftThumbnail();
    const v1 = await commit(course.id, "v1");
    await edit(thumbnail.id);
    const v2 = await commit(course.id, "v2");

    await edit(thumbnail.id, { composite: bytes("v3 composite") });

    expect(
      imagesOf(only(await thumbnailsIn(v1.id, video.lineageId))).composite
    ).toBe("v1 composite");
    expect(
      imagesOf(only(await thumbnailsIn(v2.id, video.lineageId))).composite
    ).toBe("v2 composite");
  });

  it("lets a Revert restore the image the Commit had", async () => {
    const { course, video, thumbnail } = await seedDraftThumbnail();
    await commit(course.id, "v1");
    await edit(thumbnail.id);
    const v2 = await commit(course.id, "v2");

    const { branch } = await run(
      Effect.flatMap(CommitOperationsService, (ops) => ops.revertCommit(v2.id))
    );

    const draftId = only(
      await testDb
        .select({ id: schema.commits.id })
        .from(schema.commits)
        .innerJoin(
          schema.branches,
          eq(schema.branches.id, schema.commits.branchId)
        )
        .where(
          and(
            eq(schema.branches.name, branch),
            eq(schema.commits.commitState, "draft")
          )
        )
    ).id;
    const restored = only(await thumbnailsIn(draftId, video.lineageId));
    expect(imagesOf(restored)).toEqual(V1);
  });
});
