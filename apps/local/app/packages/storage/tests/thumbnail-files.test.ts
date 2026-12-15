import { describe, expect, it } from "vitest";
import { assignStorageBuckets, classifyStorageFile } from "../buckets";

describe("the Storage page and Thumbnail PNGs", () => {
  const ownership = assignStorageBuckets(
    {
      courses: [],
      videos: [],
      footageUses: [],
      thumbnailImages: [
        "video-files/lineage/thumbnail-t-0f3c.png",
        "/storage/d/video-files/lineage/thumbnail-t-0f3c-bg.png",
      ],
    },
    ["/storage/d"]
  );

  it("puts a Thumbnail PNG some Thumbnail names in no Storage Bucket", () => {
    for (const name of ["thumbnail-t-0f3c.png", "thumbnail-t-0f3c-bg.png"]) {
      expect(
        classifyStorageFile(ownership, `video-files/lineage/${name}`)
      ).toBeNull();
    }
  });

  it("counts a Thumbnail PNG no Thumbnail names as unused", () => {
    for (const name of ["thumbnail-t.png", "thumbnail-t-0f3c-cutout.png"]) {
      expect(
        classifyStorageFile(ownership, `video-files/lineage/${name}`)
      ).toEqual({
        bucketId: "unused-thumbnail-images",
        kind: "other",
        role: "thumbnail-image",
        companionOf: null,
      });
    }
  });

  it("puts every other Video File in no Storage Bucket", () => {
    for (const relative of [
      "video-files/lineage/notes.md",
      "video-files/lineage/screenshot.png",
      "video-files/lineage/sub/thumbnail-t.png",
      "video-files/lineage/thumbnail-t.jpg",
    ]) {
      expect(classifyStorageFile(ownership, relative)).toBeNull();
    }
  });
});
