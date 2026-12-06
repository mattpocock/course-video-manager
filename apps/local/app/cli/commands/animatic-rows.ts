import { Effect } from "effect";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";

/**
 * Read a Video's whole Animatic — each real Chapter, then the Clip Mockups
 * inside it — as one stream of rows in playback order (ADR 0065). Every row
 * carries `type`, and `position`: 1..N over the Clip Mockups only, the number
 * the badge shows and `--at` takes, and `null` on a Chapter.
 */
export const listAnimaticRows = (videoId: string) =>
  Effect.gen(function* () {
    const svc = yield* ClipMockupOperationsService;
    const animatic = yield* svc.readAnimatic(videoId);

    let position = 0;
    const mockupRow = (row: (typeof animatic.clipMockups)[number]) => ({
      type: "clipMockup" as const,
      position: ++position,
      ...row,
    });
    const rows = animatic.clipMockups
      .filter((m) => m.chapterId === null)
      .map(mockupRow);
    const out: Array<
      | ReturnType<typeof mockupRow>
      | ({
          type: "chapter";
          position: null;
        } & (typeof animatic.chapters)[number])
    > = [...rows];
    for (const chapter of animatic.chapters) {
      out.push({ type: "chapter", position: null, ...chapter });
      for (const m of animatic.clipMockups) {
        if (m.chapterId === chapter.id) out.push(mockupRow(m));
      }
    }
    return out;
  });
