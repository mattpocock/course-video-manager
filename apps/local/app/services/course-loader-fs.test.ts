import { NodeContext } from "@effect/platform-node";
import { ConfigProvider, Effect } from "effect";
import { describe, expect, it } from "vitest";
import { loadExportStatusMap } from "./course-loader-fs";

describe("loadExportStatusMap", () => {
  it("counts no Video as exported when there are no Storage Roots (the planning profile)", async () => {
    const statuses = await Effect.runPromise(
      loadExportStatusMap({
        courseId: "c1",
        videos: [{ id: "v1", format: "landscape", clips: [] }],
      }).pipe(
        Effect.withConfigProvider(ConfigProvider.fromMap(new Map())),
        Effect.provide(NodeContext.layer)
      )
    );

    expect(statuses).toEqual({ v1: false });
  });
});
