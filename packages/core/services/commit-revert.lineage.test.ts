import { describe, it, expect } from "vitest";
import { Effect, Layer } from "effect";
import { eq, inArray, sql } from "drizzle-orm";
import * as schema from "../db/schema.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { ThumbnailOperationsService } from "./db-thumbnail-operations.server.js";
import {
  only,
  commit,
  revertedDraft,
  seedCourse,
  testDb,
  useRevertTestDb,
  videoIn,
  type Seed,
} from "./commit-revert-test-harness.js";

useRevertTestDb();

const thumbnailToUpload = (input: { videoId: string; thumbnailId: string }) =>
  Effect.runPromise(
    Effect.flatMap(ThumbnailOperationsService, (svc) =>
      svc.getThumbnailToUpload(input)
    ).pipe(
      Effect.provide(
        ThumbnailOperationsService.Default.pipe(
          Layer.provide(
            Layer.succeed(DrizzleService, DrizzleService.make(testDb))
          )
        )
      )
    )
  );

const TABLES = {
  clip: schema.clips,
  chapter: schema.chapters,
  clipMockup: schema.clipMockups,
  thumbnail: schema.thumbnails,
} as const;
const NAMES = ["clip", "chapter", "clipMockup", "thumbnail"] as const;

type Row = { id: string; lineageId: string; live: boolean };

const rowsOf = async (videoIds: string[]) => {
  const of = async (name: keyof typeof TABLES): Promise<Row[]> => {
    const table = TABLES[name];
    const rows = await testDb
      .select()
      .from(table)
      .where(inArray(table.videoId, videoIds));
    return rows.map((row) => ({
      id: row.id,
      lineageId: row.lineageId,
      live: "archivedAt" in row ? row.archivedAt === null : !row.archived,
    }));
  };
  return {
    clip: await of("clip"),
    chapter: await of("chapter"),
    clipMockup: await of("clipMockup"),
    thumbnail: await of("thumbnail"),
  };
};

const live = (rows: Row[]) => rows.filter((row) => row.live);
const lineages = (rows: Row[]) => rows.map((row) => row.lineageId).sort();

const commitTwiceChangingWelcome = async (seed: Seed) => {
  await testDb
    .update(schema.thumbnails)
    .set({ filePath: "thumbnail.png" })
    .where(eq(schema.thumbnails.videoId, seed.untouched.id));
  await commit(seed.course.id, "v1");
  await testDb
    .update(schema.clips)
    .set({ text: "hello again" })
    .where(eq(schema.clips.videoId, seed.untouched.id));
  return commit(seed.course.id, "v2");
};

describe("lineage of a Video's Clips, Chapters, Clip Mockups and Thumbnails", () => {
  it("a Commit's copy keeps each row's lineage", async () => {
    const seed = await seedCourse();
    const draft = await rowsOf([seed.untouched.id]);
    const v1 = await commit(seed.course.id, "v1");
    const copy = await rowsOf([await videoIn(v1.id, seed.untouched.lineageId)]);
    for (const name of NAMES) {
      expect(lineages(copy[name]), name).toEqual(lineages(draft[name]));
      expect(
        copy[name].map((row) => row.id),
        name
      ).not.toContain(only(draft[name]).id);
      expect(draft[name].length, name).toBeGreaterThan(0);
    }
  });

  it("a Revert restores each of a Video's children with the Lineage it had", async () => {
    const seed = await seedCourse();
    const before = await rowsOf([seed.untouched.id]);
    const v2 = await commitTwiceChangingWelcome(seed);

    const { draftId } = await revertedDraft(v2.id);

    const after = await rowsOf([
      await videoIn(draftId, seed.untouched.lineageId),
    ]);
    for (const name of NAMES) {
      expect(lineages(live(after[name])), name).toEqual(
        lineages(live(before[name]))
      );
    }
    const video = await videoIn(draftId, seed.untouched.lineageId);
    const [clip] = await testDb.query.clips.findMany({
      where: (c, { and, eq }) =>
        and(
          eq(c.lineageId, only(live(before.clip)).lineageId),
          eq(c.videoId, video)
        ),
    });
    expect(clip?.text).toBe("hello there");
  });

  it("never uploads a Thumbnail the author deleted, nor one of another Video", async () => {
    const seed = await seedCourse();
    const thumbnail = only(live((await rowsOf([seed.untouched.id])).thumbnail));
    await testDb
      .update(schema.thumbnails)
      .set({ filePath: "thumbnail.png" })
      .where(eq(schema.thumbnails.id, thumbnail.id));

    expect(
      (
        await thumbnailToUpload({
          videoId: seed.untouched.id,
          thumbnailId: thumbnail.id,
        })
      )?.id
    ).toBe(thumbnail.id);
    expect(
      await thumbnailToUpload({
        videoId: seed.edited.id,
        thumbnailId: thumbnail.id,
      })
    ).toBeUndefined();
    expect(
      await thumbnailToUpload({
        videoId: seed.untouched.id,
        thumbnailId: "missing",
      })
    ).toBeUndefined();

    await testDb
      .update(schema.thumbnails)
      .set({ archivedAt: sql`now()` })
      .where(eq(schema.thumbnails.id, thumbnail.id));

    expect(
      await thumbnailToUpload({
        videoId: seed.untouched.id,
        thumbnailId: thumbnail.id,
      })
    ).toBeUndefined();
  });
});
