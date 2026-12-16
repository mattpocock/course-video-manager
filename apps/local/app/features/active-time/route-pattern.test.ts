import { describe, expect, it } from "vitest";
import { routePattern } from "./route-pattern";

describe("routePattern", () => {
  it("names a page by its route, with each id as its param's name", () => {
    expect(
      routePattern("routes/_app.courses.$courseId.sections.$sectionId")
    ).toBe("/courses/:courseId/sections/:sectionId");
    expect(routePattern("routes/_app.videos.$videoId.edit")).toBe(
      "/videos/:videoId/edit"
    );
  });

  it("names the home page and an index route by their parent's path", () => {
    expect(routePattern("routes/_app._index")).toBe("/");
    expect(routePattern("routes/_app.courses.$courseId._index")).toBe(
      "/courses/:courseId"
    );
    expect(routePattern("root")).toBe("/");
  });

  it("leaves out pathless layouts and the trailing underscore that opts out of nesting", () => {
    expect(routePattern("routes/_app.storage_.$bucketId")).toBe(
      "/storage/:bucketId"
    );
    expect(routePattern("routes/teleprompter")).toBe("/teleprompter");
  });

  it("writes a splat as a star", () => {
    expect(routePattern("routes/files.$")).toBe("/files/*");
  });
});
