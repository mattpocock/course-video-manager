import { describe, it, expect } from "vitest";
import { Effect } from "effect";
import * as schema from "@/db/schema";
import { readTimeline } from "@cvm/core/services/db-timeline.server";

import {
  setupClipServiceTests,
  clipService,
  testDb,
  getItems,
  afterClip,
  afterSection,
  start,
} from "./clip-service-test-setup";

setupClipServiceTests();

const nameOf = async (videoId: string) =>
  (await Effect.runPromise(readTimeline(testDb, videoId))).map((item) =>
    item.type === "clip"
      ? "clip"
      : item.type === "chapter"
        ? item.data.name
        : item.data.line
  );

const addChapter = async (
  videoId: string,
  name: string,
  insertionPoint: Parameters<
    typeof clipService.createChapterAtInsertionPoint
  >[0]["insertionPoint"]
) =>
  clipService.createChapterAtInsertionPoint({
    videoId,
    name,
    insertionPoint,
    items: await getItems(clipService, videoId),
  });

const addMockups = (videoId: string, lines: [string, string][]) =>
  testDb.insert(schema.clipMockups).values(
    lines.map(([line, order]) => ({
      videoId,
      line,
      imagePath: `${line}.png`,
      order,
    }))
  );

const chaptersAndMockups = async () => {
  const video = await clipService.createVideo("test-video.mp4");
  const a = await addChapter(video.id, "A", start);
  const b = await addChapter(video.id, "B", afterSection(a.id));
  await addMockups(video.id, [
    ["a1", `${a.order}V`],
    ["a2", `${a.order}W`],
    ["b1", `${b.order}V`],
  ]);
  return { video, a, b };
};

describe("editor Chapter writes beside Clip Mockups", () => {
  it("adds a Chapter after a Chapter past that Chapter's Clip Mockups", async () => {
    const { video, a } = await chaptersAndMockups();

    await addChapter(video.id, "N", afterSection(a.id));

    expect(await nameOf(video.id)).toEqual(["A", "a1", "a2", "N", "B", "b1"]);
  });

  it("adds a Chapter after a Clip past the Clip Mockups trailing it", async () => {
    const video = await clipService.createVideo("test-video.mp4");
    const [clip] = await clipService.appendClips({
      videoId: video.id,
      insertionPoint: start,
      items: [],
      clips: [{ inputVideo: "test.mp4", startTime: 0, endTime: 10 }],
    });
    if (!clip) throw new Error("no Clip appended");
    await addMockups(video.id, [["m1", `${clip.order}V`]]);

    await addChapter(video.id, "N", afterClip(clip.id));

    expect(await nameOf(video.id)).toEqual(["clip", "m1", "N"]);
  });

  it("moves a Chapter one place per press, carrying its Clip Mockups", async () => {
    const { video, a, b } = await chaptersAndMockups();

    await clipService.reorderChapter(b.id, "up");
    expect(await nameOf(video.id)).toEqual(["B", "b1", "A", "a1", "a2"]);

    await clipService.reorderChapter(b.id, "down");
    expect(await nameOf(video.id)).toEqual(["A", "a1", "a2", "B", "b1"]);

    await clipService.reorderChapter(a.id, "up");
    expect(await nameOf(video.id)).toEqual(["A", "a1", "a2", "B", "b1"]);
  });
});
