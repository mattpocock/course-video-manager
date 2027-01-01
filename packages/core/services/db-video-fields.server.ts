import { Effect } from "effect";
import type { VideoFormat } from "../features/videos/video-format.js";
import type { ExpectedRev } from "./stale-write-guard.server.js";
import type { createVideoWriteOps } from "./db-video-operations.write.server.js";

type VideoFieldWrites<E, R> = Pick<
  ReturnType<typeof createVideoWriteOps>,
  | "updateVideoBody"
  | "updateVideoDescription"
  | "updateVideoSetupInstructions"
  | "updateVideoFree"
  | "updateVideoFormat"
  | "getVideoRowById"
> & {
  updateVideoTitle: (opts: {
    videoId: string;
    title: string;
    expectedRev: ExpectedRev;
  }) => Effect.Effect<unknown, E, R>;
};

export const makeUpdateVideoFields = <E, R>(ops: VideoFieldWrites<E, R>) =>
  Effect.fn("updateVideoFields")(function* (opts: {
    videoId: string;
    fields: {
      title?: string;
      body?: string;
      description?: string;
      setupInstructions?: string;
      free?: boolean;
      format?: VideoFormat;
    };
    expectedRev: ExpectedRev;
  }) {
    const { videoId, fields } = opts;
    const writes = [
      fields.body === undefined
        ? undefined
        : (expectedRev: ExpectedRev) =>
            ops.updateVideoBody({
              videoId,
              body: fields.body ?? null,
              expectedRev,
            }),
      fields.description === undefined
        ? undefined
        : (expectedRev: ExpectedRev) =>
            ops.updateVideoDescription({
              videoId,
              description: fields.description ?? null,
              expectedRev,
            }),
      fields.setupInstructions === undefined
        ? undefined
        : (expectedRev: ExpectedRev) =>
            ops.updateVideoSetupInstructions({
              videoId,
              setupInstructions: fields.setupInstructions || null,
              expectedRev,
            }),
      fields.free === undefined
        ? undefined
        : (expectedRev: ExpectedRev) =>
            ops.updateVideoFree({
              videoId,
              free: fields.free ?? false,
              expectedRev,
            }),
      fields.title === undefined
        ? undefined
        : (expectedRev: ExpectedRev) =>
            ops.updateVideoTitle({
              videoId,
              title: fields.title ?? "",
              expectedRev,
            }),
      fields.format === undefined
        ? undefined
        : (expectedRev: ExpectedRev) =>
            ops.updateVideoFormat({
              videoId,
              format: fields.format ?? "landscape",
              expectedRev,
            }),
    ].filter((write) => write !== undefined);
    for (const [index, write] of writes.entries()) {
      yield* write(index === 0 ? opts.expectedRev : "unchecked");
    }
    return yield* ops.getVideoRowById(videoId);
  });
