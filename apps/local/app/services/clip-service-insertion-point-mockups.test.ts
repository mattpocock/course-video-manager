import { describe, it, expect } from "vitest";
import { Effect } from "effect";
import { fromAny } from "@total-typescript/shoehorn";
import { eq } from "drizzle-orm";
import { generateKeyBetween } from "fractional-indexing";
import * as schema from "@/db/schema";
import { readTimeline } from "@cvm/core/services/db-timeline.server";
import type {
  DatabaseId,
  FrontendId,
  FrontendInsertionPoint,
  FrontendTimelineItem,
  InsertionPoint,
} from "./clip-service";
import {
  insertionPointAfterKey,
  placeClips,
} from "./clip-service-handler.helpers";
import {
  setupClipServiceTests,
  clipService,
  testDb,
} from "./clip-service-test-setup";
import { ActingUser } from "@cvm/core/services/acting-user";

setupClipServiceTests();

const brand = <T extends string>(id: string): T => id as T;
const frontendId = (id: string) => brand<FrontendId>(id);

const timeline = (videoId: string) =>
  Effect.runPromise(readTimeline(testDb, videoId));

const nameOf = (item: Awaited<ReturnType<typeof timeline>>[number]) =>
  item.type === "clip"
    ? item.data.videoFilename
    : item.type === "chapter"
      ? item.data.name
      : item.data.line;

const names = async (videoId: string) => (await timeline(videoId)).map(nameOf);

const take = (name: string) => ({ inputVideo: name, startTime: 0, endTime: 1 });

const place = (
  videoId: string,
  insertionPoint: InsertionPoint,
  ...clips: string[]
) =>
  Effect.runPromise(
    placeClips(fromAny(testDb), {
      videoId,
      insertionPoint,
      clips: clips.map(take),
    }).pipe(Effect.provide(ActingUser.test))
  );

const videoOf = async (...items: string[]) => {
  const { id: videoId } = await clipService.createVideo("video");
  for (const name of items) {
    const last = (await timeline(videoId)).at(-1);
    const placed = { videoId, order: generateKeyBetween(last?.order, null) };
    if (name.startsWith("m")) {
      await testDb
        .insert(schema.clipMockups)
        .values({ ...placed, line: name, imagePath: `${name}.png` });
    } else if (name === name.toUpperCase()) {
      await testDb
        .insert(schema.chapters)
        .values({ ...placed, name, archived: false });
    } else {
      await place(
        videoId,
        last
          ? insertionPointAfterKey({ type: last.type, id: last.data.id })
          : { type: "start" },
        name
      );
    }
  }
  const ids = new Map(
    (await timeline(videoId)).map((item) => [nameOf(item), item.data.id])
  );
  return { videoId, idOf: (name: string) => ids.get(name) ?? "" };
};

const afterMockup = (clipMockupId: string): InsertionPoint => ({
  type: "after-clip-mockup",
  clipMockupId,
});

const archiveMockup = (id: string, archived: boolean) =>
  testDb
    .update(schema.clipMockups)
    .set({ archived })
    .where(eq(schema.clipMockups.id, id));

describe("a Take saved at a Clip Mockup", () => {
  it("lands after it and before the next item, in order, and the Clip Mockup stays", async () => {
    const { videoId, idOf } = await videoOf("A", "m1", "m2", "b");

    await place(videoId, afterMockup(idOf("m1")), "t1", "t2");

    expect(await names(videoId)).toEqual(["A", "m1", "t1", "t2", "m2", "b"]);
  });

  it("lands where a deleted Clip Mockup stood, and restoring it puts it back before the Take", async () => {
    const { videoId, idOf } = await videoOf("a", "m1", "m2", "b");
    await archiveMockup(idOf("m1"), true);

    await place(videoId, afterMockup(idOf("m1")), "t1");

    expect(await names(videoId)).toEqual(["a", "t1", "m2", "b"]);
    await archiveMockup(idOf("m1"), false);
    expect(await names(videoId)).toEqual(["a", "m1", "t1", "m2", "b"]);
  });

  it("lands at the end when the Clip Mockup is gone, or is another Video's", async () => {
    const { videoId } = await videoOf("a", "m1");
    const other = await videoOf("m1");

    await place(videoId, afterMockup(crypto.randomUUID()), "t1");
    await place(videoId, afterMockup(other.idOf("m1")), "t2");

    expect(await names(videoId)).toEqual(["a", "m1", "t1", "t2"]);
  });

  it("is saved even when a restored item shares the anchor's key", async () => {
    const { videoId, idOf } = await videoOf("a", "m1", "b");
    const [, anchor] = await timeline(videoId);
    await testDb.insert(schema.clipMockups).values({
      videoId,
      line: "m1 twin",
      imagePath: "twin.png",
      order: anchor?.order ?? "",
    });

    await place(videoId, afterMockup(idOf("m1")), "t1");

    expect((await names(videoId)).slice(3)).toEqual(["t1", "b"]);
  });
});

describe("the editor's insertion point, as the server is told it", () => {
  const append = async (
    videoId: string,
    insertionPoint: FrontendInsertionPoint,
    change: (items: FrontendTimelineItem[]) => FrontendTimelineItem[] = (
      items
    ) => items
  ) => {
    const items = (await timeline(videoId)).map((item): FrontendTimelineItem =>
      item.type === "clipMockup"
        ? {
            type: "clip-mockup",
            frontendId: frontendId(nameOf(item)),
            clipMockupId: item.data.id,
          }
        : {
            type: item.type === "clip" ? "on-database" : "chapter-on-database",
            frontendId: frontendId(nameOf(item)),
            databaseId: brand<DatabaseId>(item.data.id),
          }
    );
    await clipService.appendClips({
      videoId,
      insertionPoint,
      items: change(items),
      clips: [take("t1")],
    });
    return names(videoId);
  };

  it("names the Clip Mockup it sits after", async () => {
    const { videoId } = await videoOf("a", "m1", "m2");

    expect(
      await append(videoId, {
        type: "after-clip-mockup",
        frontendClipMockupId: frontendId("m1"),
      })
    ).toEqual(["a", "m1", "t1", "m2"]);
  });

  it("after a Take not saved yet, names the Clip Mockup that Take was filmed after", async () => {
    const { videoId } = await videoOf("a", "m1", "m2");

    expect(
      await append(
        videoId,
        { type: "after-clip", frontendClipId: frontendId("unsaved") },
        ([a, m1, ...rest]) => [
          ...(a ? [a] : []),
          ...(m1 ? [m1] : []),
          { type: "optimistically-added", frontendId: frontendId("unsaved") },
          ...rest,
        ]
      )
    ).toEqual(["a", "m1", "t1", "m2"]);
  });

  it("at the end, lands before the Clip Mockups that end the Video, as the editor shows it", async () => {
    const { videoId } = await videoOf("a", "m1", "m2");

    expect(await append(videoId, { type: "end" })).toEqual([
      "a",
      "t1",
      "m1",
      "m2",
    ]);
  });
});

describe("a Chapter added beside a Clip Mockup", () => {
  it("at the insertion point, goes right after it", async () => {
    const { videoId, idOf } = await videoOf("A", "m1", "m2");

    await clipService.createChapterAtInsertionPoint({
      videoId,
      name: "B",
      insertionPoint: {
        type: "after-clip-mockup",
        frontendClipMockupId: frontendId("m1"),
      },
      items: [
        {
          type: "clip-mockup",
          frontendId: frontendId("m1"),
          clipMockupId: idOf("m1"),
        },
      ],
    });

    expect(await names(videoId)).toEqual(["A", "m1", "B", "m2"]);
  });

  it.each([
    { position: "before" as const, expected: ["A", "m1", "B", "m2", "m3"] },
    { position: "after" as const, expected: ["A", "m1", "m2", "B", "m3"] },
  ])("goes right $position it", async ({ position, expected }) => {
    const { videoId, idOf } = await videoOf("A", "m1", "m2", "m3");

    await clipService.createChapterAtPosition({
      videoId,
      name: "B",
      position,
      targetItemId: idOf("m2"),
      targetItemType: "clipMockup",
    });

    expect(await names(videoId)).toEqual(expected);
  });
});
