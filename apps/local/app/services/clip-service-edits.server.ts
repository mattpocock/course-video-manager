import type { RecordEditInput } from "@cvm/core/services/edit-log.server";
import type { ClipServiceEvent } from "./clip-service";

export const editsOfClipServiceEvent = (
  event: ClipServiceEvent,
  result: unknown
): RecordEditInput[] => {
  const each = (
    kind: Exclude<RecordEditInput["kind"], "placement">,
    ids: readonly string[],
    action: RecordEditInput["action"]
  ): RecordEditInput[] => [...new Set(ids)].map((id) => ({ kind, id, action }));
  switch (event.type) {
    case "create-video":
    case "get-timeline":
    case "get-footage-stats":
    case "update-mic-eq":
      return [];
    case "append-clips":
      return each("clip", createdIds(result), "create");
    case "create-effect-clip-at-position":
      return each("clip", createdIds(result), "create");
    case "create-chapter-at-insertion-point":
    case "create-chapter-at-position":
      return each("chapter", createdIds(result), "create");
    case "create-video-from-selection":
      return each("video", createdIds(result), "create");
    case "autofill-chapters":
      return each("video", [event.input.videoId], "update");
    case "archive-clips":
      return each("clip", event.clipIds, "archive");
    case "unarchive-clips":
      return each("clip", event.clipIds, "restore");
    case "update-clips":
      return each(
        "clip",
        event.clips.map((clip) => clip.id),
        "update"
      );
    case "update-pause":
    case "update-zoom":
    case "update-clip-text":
    case "update-scene-override":
    case "update-mic-offset":
      return each("clip", [event.clipId], "update");
    case "reorder-clip":
      return each("clip", [event.clipId], "move");
    case "archive-clip-mockups":
      return each("clip-mockup", event.clipMockupIds, "archive");
    case "unarchive-clip-mockups":
      return each("clip-mockup", event.clipMockupIds, "restore");
    case "reorder-clip-mockup":
      return each("clip-mockup", [event.clipMockupId], "move");
    case "update-chapter":
      return each("chapter", [event.chapterId], "update");
    case "reorder-chapter":
      return each("chapter", [event.chapterId], "move");
    case "archive-chapters":
      return each("chapter", event.chapterIds, "archive");
  }
};

const createdIds = (result: unknown): string[] => {
  const rows = Array.isArray(result) ? result : [result];
  return rows.flatMap((row: unknown) =>
    typeof row === "object" &&
    row !== null &&
    "id" in row &&
    typeof row.id === "string"
      ? [row.id]
      : []
  );
};
