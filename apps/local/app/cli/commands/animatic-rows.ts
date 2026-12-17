import { Effect } from "effect";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import { ClipOperationsService } from "@/services/db-clip-operations.server";

const timelinePositions = (videoId: string) =>
  Effect.gen(function* () {
    const items = yield* (yield* ClipOperationsService).listTimelineOrder(
      videoId
    );
    const at = new Map(items.map((item, i) => [item.id, i + 1]));
    return <Row extends { readonly id: string }>(row: Row) => ({
      ...row,
      timelinePosition: at.get(row.id) ?? null,
    });
  });

export const listClipMockupRows = (videoId: string) =>
  Effect.gen(function* () {
    const svc = yield* ClipMockupOperationsService;
    const rows = yield* svc.listClipMockupsByVideoId(videoId);
    return rows.map(yield* timelinePositions(videoId));
  });

/**
 * Read a Video's whole Animatic — its Chapters and Clip Mockups in timeline
 * order, its Clips left out — as one stream of rows (ADR 0066, mattpocock/personal-wiki#1048). Every row
 * carries `type`; `position`, 1..N over the Clip Mockups only, the number the
 * badge shows and `--at` takes, and `null` on a Chapter; and
 * `timelinePosition`, counted over Clips too.
 */
export const listAnimaticRows = (videoId: string) =>
  Effect.gen(function* () {
    const svc = yield* ClipMockupOperationsService;
    const animatic = yield* svc.readAnimatic(videoId);
    const placed = yield* timelinePositions(videoId);

    let position = 0;
    const mockupRow = (row: (typeof animatic.clipMockups)[number]) =>
      placed({ type: "clipMockup" as const, position: ++position, ...row });
    const chapterRow = (chapter: (typeof animatic.chapters)[number]) =>
      placed({ type: "chapter" as const, position: null, ...chapter });
    const out: Array<
      ReturnType<typeof mockupRow> | ReturnType<typeof chapterRow>
    > = animatic.clipMockups.filter((m) => m.chapterId === null).map(mockupRow);
    for (const chapter of animatic.chapters) {
      out.push(chapterRow(chapter));
      for (const m of animatic.clipMockups) {
        if (m.chapterId === chapter.id) out.push(mockupRow(m));
      }
    }
    return out;
  });
