import { describe, it, expect } from "vitest";
import { Effect, Layer } from "effect";
import { and, eq, inArray, sql } from "drizzle-orm";
import * as schema from "../db/schema.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { ThumbnailOperationsService } from "./db-thumbnail-operations.server.js";
import {
  run,
  only,
  commit,
  revert,
  seedCourse,
  testDb,
  useRevertTestDb,
  type Seed,
} from "./revert-head-commit-test-harness.js";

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

const videoInCommit = async (commitId: string, lineageId: string) => {
  const rows = await testDb
    .select({ id: schema.videos.id })
    .from(schema.videos)
    .innerJoin(schema.lessons, eq(schema.lessons.id, schema.videos.lessonId))
    .innerJoin(
      schema.sections,
      eq(schema.sections.id, schema.lessons.sectionId)
    )
    .where(
      and(
        eq(schema.sections.commitId, commitId),
        eq(schema.videos.lineageId, lineageId)
      )
    );
  return only(rows).id;
};

const commitTwiceChangingWelcome = async (seed: Seed) => {
  await testDb
    .update(schema.thumbnails)
    .set({ filePath: "thumbnail.png" })
    .where(eq(schema.thumbnails.videoId, seed.untouched.id));
  const v1 = await commit(seed.course.id, "v1");
  await testDb
    .update(schema.clips)
    .set({ text: "hello again" })
    .where(eq(schema.clips.videoId, seed.untouched.id));
  await commit(seed.course.id, "v2");
  return v1;
};

describe("lineage of a Video's Clips, Chapters, Clip Mockups and Thumbnails", () => {
  it("a Commit's copy keeps each row's lineage", async () => {
    const seed = await seedCourse();
    const draft = await rowsOf([seed.untouched.id]);
    const v1 = await commit(seed.course.id, "v1");
    const copy = await rowsOf([
      await videoInCommit(v1.id, seed.untouched.lineageId),
    ]);
    for (const name of NAMES) {
      expect(lineages(copy[name]), name).toEqual(lineages(draft[name]));
      expect(
        copy[name].map((row) => row.id),
        name
      ).not.toContain(only(draft[name]).id);
      expect(draft[name].length, name).toBeGreaterThan(0);
    }
  });

  it("a Revert that rewrites a Video's children restores each with the lineage it had", async () => {
    const seed = await seedCourse();
    const before = await rowsOf([seed.untouched.id]);
    await commitTwiceChangingWelcome(seed);

    await run(revert({ courseId: seed.course.id }));

    const after = await rowsOf([seed.untouched.id]);
    for (const name of NAMES) {
      const restored = live(after[name]);
      expect(lineages(restored), name).toEqual(lineages(live(before[name])));
      expect(
        restored.map((row) => row.id),
        `${name} was replaced, not kept`
      ).not.toEqual(live(before[name]).map((row) => row.id));
    }
  });

  it("a YouTube upload queued before a Revert uploads the restored Thumbnail of the same lineage", async () => {
    const seed = await seedCourse();
    const queued = only(live((await rowsOf([seed.untouched.id])).thumbnail));
    await commitTwiceChangingWelcome(seed);

    await run(revert({ courseId: seed.course.id }));

    const restored = only(live((await rowsOf([seed.untouched.id])).thumbnail));
    expect(restored.id).not.toBe(queued.id);
    const uploaded = await thumbnailToUpload({
      videoId: seed.untouched.id,
      thumbnailId: queued.id,
    });
    expect(uploaded?.id).toBe(restored.id);
    expect(uploaded?.filePath).toBe("thumbnail.png");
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
