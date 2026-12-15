import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NodeContext } from "@effect/platform-node";
import { Effect } from "effect";
import { nowMs, toDate } from "@/packages/clock";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { Database } from "@cvm/core/services/drizzle-service.server";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import type { StorageRoots } from "../index";
import { bucketCanBeDeleted } from "../client";
import { deleteOtherStorageBucket } from "../delete";
import type { DirtyBitReader } from "../lib/dirty-bit";
import type { StorageBucketFilesMessage } from "../lib/scan-wire";
import { streamStorageBucketFiles } from "../scan";

const BUCKET = "unused-thumbnail-images";
const HOUR_AGO = toDate(nowMs() - 60 * 60 * 1000);

let testDb: TestDb;
let base: string;
let d: string;
let e: string;
let roots: StorageRoots;

const db = (): Database => testDb;

const first = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("no row inserted");
  return row;
};

const put = (dir: string, relative: string, bytes = 10) => {
  const full = path.join(dir, relative);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, Buffer.alloc(bytes));
  fs.utimesSync(full, HOUR_AGO, HOUR_AGO);
  return full;
};

const exists = (dir: string, relative: string) =>
  fs.existsSync(path.join(dir, relative));

const fakeDirtyBit: DirtyBitReader = () => Effect.succeed("clean");

beforeAll(async () => {
  ({ testDb } = await createTestDb());
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  base = fs.mkdtempSync(path.join(os.tmpdir(), "storage-thumbnails-"));
  d = path.join(base, "d");
  e = path.join(base, "e");
  fs.mkdirSync(d);
  fs.mkdirSync(e);
  roots = [d, e];
});

afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

const seedVideo = async (commitState: "draft" | "committed") => {
  const course = first(
    await testDb
      .insert(schema.courses)
      .values({ name: `course-${commitState}` })
      .returning()
  );
  const commit = first(
    await testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: commitState, commitState })
      .returning()
  );
  const section = first(
    await testDb
      .insert(schema.sections)
      .values({ commitId: commit.id, order: 1 })
      .returning()
  );
  const lesson = first(
    await testDb
      .insert(schema.lessons)
      .values({ sectionId: section.id, order: 1 })
      .returning()
  );
  const video = first(
    await testDb
      .insert(schema.videos)
      .values({
        title: "v",
        originalFootagePath: "",
        lessonId: lesson.id,
        lineageId: "lin",
      })
      .returning()
  );
  return video.id;
};

const seedThumbnail = async (
  videoId: string,
  composite: string,
  layers: unknown,
  archived = false
) => {
  await testDb.insert(schema.thumbnails).values({
    videoId,
    filePath: composite,
    layers,
    archivedAt: archived ? toDate(nowMs()) : null,
  });
};

const seedEditedThumbnail = async () => {
  const draft = await seedVideo("draft");
  const committed = await seedVideo("committed");
  await seedThumbnail(draft, "video-files/lin/thumbnail-t-new.png", {
    backgroundPhoto: {
      filePath: "video-files/lin/thumbnail-t-new-bg.png",
      horizontalPosition: 0,
    },
    diagram: null,
    cutout: {
      filePath: "video-files/lin/thumbnail-t-new-cutout.png",
      horizontalPosition: 3,
    },
  });
  await seedThumbnail(committed, "video-files/lin/thumbnail-t.png", {
    backgroundPhoto: {
      filePath: "video-files/lin/thumbnail-t-bg.png",
      horizontalPosition: 0,
    },
    diagram: {
      filePath: "video-files/lin/thumbnail-t-diagram.png",
      horizontalPosition: 1,
    },
    cutout: null,
  });
  for (const name of [
    "thumbnail-t-new.png",
    "thumbnail-t-new-bg.png",
    "thumbnail-t-new-cutout.png",
    "thumbnail-t.png",
    "thumbnail-t-bg.png",
    "thumbnail-t-diagram.png",
  ]) {
    put(d, `video-files/lin/${name}`);
  }
  put(d, "video-files/lin/thumbnail-t-mid.png", 30);
  put(d, "video-files/lin/thumbnail-t-mid-bg.png", 20);
  put(e, "video-files/lin/thumbnail-t-mid.png", 30);
  put(d, "video-files/lin/notes.md");
  put(d, "video-files/lin/screenshot.png");
};

const listing = async () => {
  const messages: StorageBucketFilesMessage[] = [];
  await Effect.runPromise(
    streamStorageBucketFiles({
      db: db(),
      roots,
      bucketId: BUCKET,
      readDirtyBit: fakeDirtyBit,
      emit: (m) => messages.push(m),
    }).pipe(Effect.provide(NodeContext.layer))
  );
  const bucket = messages.flatMap((m) =>
    m.type === "bucket-identified" ? [m.bucket] : []
  )[0];
  const files = messages
    .flatMap((m) => (m.type === "files-found" ? m.files : []))
    .map((f) => `${f.location === d ? "d" : "e"}:${f.path}:${f.role}`)
    .sort();
  return { bucket, files };
};

describe("Thumbnail images no Thumbnail uses", () => {
  it("lists a PNG no Draft or Commit Thumbnail names, and never one a Commit's Thumbnail names", async () => {
    await seedEditedThumbnail();

    const { bucket, files } = await listing();

    expect(bucket?.id).toBe(BUCKET);
    expect(files).toEqual([
      "d:video-files/lin/thumbnail-t-mid-bg.png:thumbnail-image",
      "d:video-files/lin/thumbnail-t-mid.png:thumbnail-image",
      "e:video-files/lin/thumbnail-t-mid.png:thumbnail-image",
    ]);
  });

  it("keeps a PNG an archived Thumbnail names", async () => {
    const draft = await seedVideo("draft");
    await seedThumbnail(
      draft,
      "video-files/lin/thumbnail-a.png",
      { backgroundPhoto: { filePath: "video-files/lin/thumbnail-a.png" } },
      true
    );
    put(d, "video-files/lin/thumbnail-a.png");

    expect((await listing()).files).toEqual([]);
  });

  it("deletes nothing when listed, only when asked", async () => {
    await seedEditedThumbnail();
    await listing();
    expect(exists(d, "video-files/lin/thumbnail-t-mid.png")).toBe(true);
    expect(exists(e, "video-files/lin/thumbnail-t-mid.png")).toBe(true);
  });

  it("is a bucket the Storage page offers to delete", async () => {
    const { bucket } = await listing();
    if (bucket === undefined) throw new Error("no bucket identified");
    expect(bucketCanBeDeleted(bucket)).toBe(true);
  });

  it("deletes the unused PNGs on every root, and leaves every used one and every other Video File", async () => {
    await seedEditedThumbnail();

    const result = await Effect.runPromise(
      deleteOtherStorageBucket({
        db: db(),
        roots,
        bucketId: BUCKET,
        scratchDir: path.join(base, "scratch"),
      })
    );

    expect(result).toEqual({
      bucketId: BUCKET,
      deleted: [
        { location: d, files: 2, bytes: 50 },
        { location: e, files: 1, bytes: 30 },
      ],
      left: [],
    });
    expect(exists(d, "video-files/lin/thumbnail-t-mid.png")).toBe(false);
    expect(exists(e, "video-files/lin/thumbnail-t-mid.png")).toBe(false);
    for (const name of [
      "thumbnail-t-new.png",
      "thumbnail-t-new-bg.png",
      "thumbnail-t-new-cutout.png",
      "thumbnail-t.png",
      "thumbnail-t-bg.png",
      "thumbnail-t-diagram.png",
      "notes.md",
      "screenshot.png",
    ]) {
      expect(exists(d, `video-files/lin/${name}`)).toBe(true);
    }
    expect(fs.existsSync(path.join(e, "video-files/lin"))).toBe(true);
  });

  it("re-reads the database at delete time: a PNG a Thumbnail names by then is kept", async () => {
    await seedEditedThumbnail();
    const draft = await seedVideo("draft");
    await seedThumbnail(draft, "video-files/lin/thumbnail-t-mid.png", {
      backgroundPhoto: { filePath: "video-files/lin/thumbnail-t-mid-bg.png" },
    });

    const result = await Effect.runPromise(
      deleteOtherStorageBucket({
        db: db(),
        roots,
        bucketId: BUCKET,
        scratchDir: path.join(base, "scratch"),
        files: [
          { location: d, path: "video-files/lin/thumbnail-t-mid.png" },
          { location: d, path: "video-files/lin/thumbnail-t-mid-bg.png" },
        ],
      })
    );

    expect(result.deleted).toEqual([]);
    expect(exists(d, "video-files/lin/thumbnail-t-mid.png")).toBe(true);
    expect(exists(d, "video-files/lin/thumbnail-t-mid-bg.png")).toBe(true);
  });

  it("leaves a PNG changed in the last ten minutes: a Thumbnail save may not have recorded it yet", async () => {
    await seedEditedThumbnail();
    const fresh = put(d, "video-files/lin/thumbnail-t-saving.png");
    fs.utimesSync(fresh, toDate(nowMs()), toDate(nowMs()));

    const result = await Effect.runPromise(
      deleteOtherStorageBucket({
        db: db(),
        roots,
        bucketId: BUCKET,
        scratchDir: path.join(base, "scratch"),
        files: [
          { location: d, path: "video-files/lin/thumbnail-t-saving.png" },
        ],
      })
    );

    expect(result.deleted).toEqual([]);
    expect(result.left.map((l) => [l.location, l.path])).toEqual([
      [d, "video-files/lin/thumbnail-t-saving.png"],
    ]);
    expect(result.left[0]?.message).toContain("changed in the last 10 minutes");
    expect(exists(d, "video-files/lin/thumbnail-t-saving.png")).toBe(true);
  });
});
