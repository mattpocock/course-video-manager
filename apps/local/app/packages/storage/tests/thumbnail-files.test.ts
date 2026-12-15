import { describe, expect, it } from "vitest";
import { assignStorageBuckets, classifyStorageFile } from "../buckets";

describe("the Storage page and Thumbnail PNGs", () => {
  it("puts a Thumbnail PNG in no Storage Bucket, so nothing there can delete it", () => {
    const ownership = assignStorageBuckets(
      { courses: [], videos: [], footageUses: [] },
      ["/storage/d"]
    );
    for (const name of [
      "thumbnail-t.png",
      "thumbnail-t-0f3c-bg.png",
      "thumbnail-t-0f3c-cutout.png",
    ]) {
      expect(
        classifyStorageFile(ownership, `video-files/lineage/${name}`)
      ).toBeNull();
    }
  });
});
