import { createHash } from "node:crypto";
import { Effect } from "effect";
import {
  readAnimaticClipMockupFiles,
  type AnimaticRowFiles,
} from "@/services/animatic-clip-mockup-files.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { readTimeline, type TimelineItem } from "@/services/db-timeline.server";
import { DrizzleService } from "@/services/drizzle-service.server";

export const readEditorClipMockups = Effect.fn("readEditorClipMockups")(
  function* (lineageId: string, timeline: readonly TimelineItem[]) {
    const rows = timeline.flatMap((item) =>
      item.type === "clipMockup" ? [item.data] : []
    );
    const files = yield* readAnimaticClipMockupFiles(lineageId, rows);
    const filesById: Record<string, AnimaticRowFiles> = Object.fromEntries(
      rows.flatMap((row, index) => {
        const rowFiles = files[index];
        return rowFiles ? [[row.id, rowFiles] as const] : [];
      })
    );
    const signature = createHash("sha256")
      .update(JSON.stringify([rows, files]))
      .digest("hex");
    return { filesById, signature };
  }
);

export const loadClipMockupsSignature = Effect.fn("loadClipMockupsSignature")(
  function* (videoId: string) {
    const videoOps = yield* VideoOperationsService;
    const video = yield* videoOps.getVideoRowById(videoId);
    const timeline = yield* readTimeline(yield* DrizzleService, videoId);
    return (yield* readEditorClipMockups(video.lineageId, timeline)).signature;
  }
);
