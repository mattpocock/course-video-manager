import { describe, expect, it } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { replaceVideoChapters } from "@/services/autofill-chapters-write.server";
import { mergeTimeline } from "@cvm/core/lib/timeline";
import {
  clipService,
  setupClipServiceTests,
  start,
  testDb,
} from "./clip-service-test-setup";

setupClipServiceTests();

const seedPlannedVideo = async () => {
  const video = await clipService.createVideo("v.mp4");
  const [clip] = await clipService.appendClips({
    videoId: video.id,
    insertionPoint: start,
    items: [],
    clips: [{ inputVideo: "x.mp4", startTime: 0, endTime: 1 }],
  });
  const [first, second] = await testDb
    .insert(schema.chapters)
    .values([
      { videoId: video.id, name: "First", order: "a0" },
      { videoId: video.id, name: "Second", order: "a2" },
    ])
    .returning();
  if (!clip || !first || !second) throw new Error("no seed");
  expect(clip.order).toBe("a0");
  await testDb.insert(schema.clipMockups).values([
    { videoId: video.id, line: "Three", imagePath: "3.png", order: "a3" },
    { videoId: video.id, line: "Two", imagePath: "2.png", order: "a1V" },
    { videoId: video.id, line: "One", imagePath: "1.png", order: "a1" },
  ]);
  return { video, clip };
};

const animaticOf = async (videoId: string) => {
  const active = await testDb.query.chapters.findMany({
    where: and(
      eq(schema.chapters.videoId, videoId),
      eq(schema.chapters.archived, false)
    ),
    orderBy: asc(schema.chapters.order),
  });
  const mockups = await testDb.query.clipMockups.findMany({
    where: eq(schema.clipMockups.videoId, videoId),
  });
  let above: string | undefined;
  const placed = mergeTimeline({
    clips: [],
    chapters: active,
    clipMockups: mockups,
  }).flatMap((item) => {
    if (item.type === "chapter") {
      above = item.data.name;
      return [];
    }
    return [[item.data.line, above]];
  });
  return { chapters: active.map((c) => c.name), clipMockups: placed };
};

describe("replaceVideoChapters with Clip Mockups", () => {
  it("leaves the Video's Clip Mockups where they are, under the new Chapter above them", async () => {
    const { video, clip } = await seedPlannedVideo();

    await replaceVideoChapters(testDb, {
      videoId: video.id,
      proposals: [{ title: "Autofilled", beforeClipId: clip.id }],
    });

    expect(await animaticOf(video.id)).toEqual({
      chapters: ["Autofilled"],
      clipMockups: [
        ["One", "Autofilled"],
        ["Two", "Autofilled"],
        ["Three", "Autofilled"],
      ],
    });
  });

  it("leaves the Chapters alone when no proposal is valid and Clip Mockups need a home", async () => {
    const { video } = await seedPlannedVideo();

    const written = await replaceVideoChapters(testDb, {
      videoId: video.id,
      proposals: [{ title: "Invented", beforeClipId: "no-such-clip" }],
    });

    expect(written).toEqual([]);
    expect((await animaticOf(video.id)).chapters).toEqual(["First", "Second"]);
  });
});
