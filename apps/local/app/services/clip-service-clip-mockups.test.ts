import { describe, it, expect } from "vitest";
import { Effect } from "effect";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { readTimeline } from "@cvm/core/services/db-timeline.server";
import { createClipOperations } from "@cvm/core/services/db-clip-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { generateKeyBetween } from "fractional-indexing";
import {
  setupClipServiceTests,
  clipService,
  testDb,
} from "./clip-service-test-setup";
import { ActingUser } from "@cvm/core/services/acting-user";

setupClipServiceTests();

const namesOf = async (videoId: string) =>
  (await Effect.runPromise(readTimeline(testDb, videoId))).map((item) =>
    item.type === "clip"
      ? item.data.text
      : item.type === "chapter"
        ? `# ${item.data.name}`
        : item.data.line
  );

const appendOrder = async (videoId: string) =>
  generateKeyBetween(
    (await Effect.runPromise(readTimeline(testDb, videoId))).at(-1)?.order ??
      null,
    null
  );

const seedVideo = async (
  entries: string[],
  format: "landscape" | "short" = "landscape"
) => {
  const video = await clipService.createVideo("test-video.mp4");
  await testDb
    .update(schema.videos)
    .set({ format })
    .where(eq(schema.videos.id, video.id));
  const ids = new Map<string, string>();
  for (const entry of entries) {
    if (entry.startsWith("# ")) {
      await testDb.insert(schema.chapters).values({
        videoId: video.id,
        name: entry.slice(2),
        order: await appendOrder(video.id),
      });
    } else if (entry.startsWith("clip:")) {
      await Effect.runPromise(
        createClipOperations(DrizzleService.make(testDb))
          .createClip({
            videoId: video.id,
            videoFilename: "x.mp4",
            sourceStartTime: 0,
            sourceEndTime: 1,
            text: entry,
            transcriptWords: [],
            beforeItemId: null,
          })
          .pipe(Effect.provide(ActingUser.test))
      );
    } else {
      const rows = await testDb
        .insert(schema.clipMockups)
        .values({
          videoId: video.id,
          line: entry,
          imagePath: `${entry}.png`,
          order: await appendOrder(video.id),
        })
        .returning();
      for (const row of rows) ids.set(entry, row.id);
    }
  }
  const idOf = (line: string) => {
    const found = ids.get(line);
    if (found === undefined) throw new Error(`no Clip Mockup ${line}`);
    return found;
  };
  return { videoId: video.id, idOf };
};

describe("the editor deletes a Clip Mockup, and undoes it", () => {
  it("archives it, and un-archives the same row in its place", async () => {
    const { videoId, idOf } = await seedVideo(["# A", "clip:c1", "m1", "m2"]);

    await clipService.archiveClipMockups([idOf("m1")]);
    expect(await namesOf(videoId)).toEqual(["# A", "clip:c1", "m2"]);

    await clipService.unarchiveClipMockups([idOf("m1")]);
    expect(await namesOf(videoId)).toEqual(["# A", "clip:c1", "m1", "m2"]);
  });

  it("refuses to delete a Short's Camera Clip Mockup while Code moments follow it", async () => {
    const { videoId, idOf } = await seedVideo(["camera", "code"], "short");

    await expect(
      clipService.archiveClipMockups([idOf("camera")])
    ).rejects.toThrow(
      /Camera moment; deleting it would leave a Code moment first/
    );
    expect(await namesOf(videoId)).toEqual(["camera", "code"]);
  });

  it("deletes a Short's Camera Clip Mockup once a filmed Clip opens the Short", async () => {
    const { videoId, idOf } = await seedVideo(
      ["clip:hook", "camera", "code"],
      "short"
    );

    await clipService.archiveClipMockups([idOf("camera")]);

    expect(await namesOf(videoId)).toEqual(["clip:hook", "code"]);
  });
});

describe("the editor moves a Clip Mockup one item at a time", () => {
  it("steps past Clips, Clip Mockups and Chapters", async () => {
    const { videoId, idOf } = await seedVideo([
      "# A",
      "clip:c1",
      "m1",
      "m2",
      "# B",
    ]);

    await clipService.reorderClipMockup(idOf("m1"), "up");
    expect(await namesOf(videoId)).toEqual([
      "# A",
      "m1",
      "clip:c1",
      "m2",
      "# B",
    ]);

    await clipService.reorderClipMockup(idOf("m1"), "up");
    expect(await namesOf(videoId)).toEqual([
      "m1",
      "# A",
      "clip:c1",
      "m2",
      "# B",
    ]);

    await clipService.reorderClipMockup(idOf("m2"), "down");
    expect(await namesOf(videoId)).toEqual([
      "m1",
      "# A",
      "clip:c1",
      "# B",
      "m2",
    ]);
  });

  it("refuses a move that would put a Code moment before a Short's Camera moment", async () => {
    const { videoId, idOf } = await seedVideo(["camera", "code"], "short");

    await expect(
      clipService.reorderClipMockup(idOf("code"), "up")
    ).rejects.toThrow(
      /would put a Code moment before this Short's Camera moment/
    );
    expect(await namesOf(videoId)).toEqual(["camera", "code"]);
  });
});
