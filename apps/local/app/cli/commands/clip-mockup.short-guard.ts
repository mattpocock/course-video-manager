import { Effect } from "effect";
import { type ClipMockupPlacement } from "@/services/db-clip-mockup-operations.server";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { placementIndexIn } from "@cvm/core/lib/clip-mockup-placement";
import type { ShortScene } from "@/services/short-clip-mockup-frame";
import { notFound, parseError, type ParseError } from "@/cli/helpers";
import type { FrameSource, FrameSpec } from "./clip-mockup.batch";
import {
  landscapeAddProblem,
  momentsOf,
  shortAddAboveCameraProblem,
  shortAddProblem,
  shortDeleteProblem,
  shortMoveProblem,
  shortUpdateProblem,
} from "./clip-mockup.short";

/**
 * The `cvm clip-mockup` verbs' side of a Short's order rule: each reads the
 * rows the rule needs, asks `clip-mockup.short.ts`, and fails with its reason
 * (exit 3) before anything is captured or written. On a Landscape Video every
 * one of them lets the write through unchanged.
 */

const refuse = (problem: string | undefined) =>
  problem === undefined
    ? Effect.void
    : Effect.fail(parseError(problem, "clipMockup"));

/**
 * A Clip Mockup's Video's format, read even when the Video is archived. The
 * bare Video row: its Lesson, Section and repo are no use here.
 */
const isShortVideo = (videoId: string) =>
  Effect.gen(function* () {
    const svc = yield* VideoOperationsService;
    const row = yield* svc
      .getVideoRowById(videoId)
      .pipe(Effect.catchTag("NotFoundError", () => notFound("video", videoId)));
    return row.format === "short";
  });

/**
 * A Short's moments — its Clips and Clip Mockups, Chapters aside — in
 * timeline order: their positions are their scenes.
 */
const shortMomentsOf = (videoId: string) =>
  Effect.gen(function* () {
    const svc = yield* ClipOperationsService;
    return momentsOf(yield* svc.listTimelineOrder(videoId));
  });

export const shortOrderOf = (videoId: string) =>
  Effect.map(shortMomentsOf(videoId), (moments) => moments.map((m) => m.id));

const timelineAt = (
  videoId: string,
  placement: ClipMockupPlacement,
  excludeId?: string
) =>
  Effect.gen(function* () {
    const items = yield* (yield* ClipOperationsService).listTimelineOrder(
      videoId
    );
    const rest = items.filter((item) => item.id !== excludeId);
    return { items, rest, at: placementIndexIn(rest, placement) };
  });

/**
 * `add`: what each moment's frame is made from, once the order is checked. A
 * Short's moments land where `placement` puts them, after the moments (Clips
 * and Clip Mockups) above that point; a run above its Camera moment is
 * refused.
 */
export const addFrameSpecs = (
  video: { readonly id: string; readonly format: string },
  moments: ReadonlyArray<{
    readonly entry: number;
    readonly scene: ShortScene | undefined;
    readonly frame: FrameSource | undefined;
  }>,
  placement: ClipMockupPlacement
) =>
  Effect.gen(function* () {
    if (video.format !== "short") {
      yield* refuse(landscapeAddProblem(moments));
      return moments.map((m): FrameSpec => ({
        format: "landscape",
        source: m.frame!,
      }));
    }
    const { rest, at } = yield* timelineAt(video.id, placement);
    const above = momentsOf(rest.slice(0, Math.max(at, 0)));
    yield* refuse(
      shortAddAboveCameraProblem(above.length, momentsOf(rest).length) ??
        shortAddProblem(
          {
            moments: above.length,
            mockups: above.filter((m) => m.type === "clipMockup").length,
          },
          moments
        )
    );
    return moments.map((m): FrameSpec =>
      m.scene === "camera"
        ? { format: "short", scene: "camera" }
        : { format: "short", scene: "code", source: m.frame! }
    );
  });

/**
 * `update`: the frame a new picture makes for the Clip Mockup with this id —
 * a Code frame on a Short (`shortOrder` is its moment ids), refused on its
 * Camera moment.
 */
export const updateFrameSpec = (params: {
  readonly entry: number;
  readonly clipMockupId: string;
  readonly source: FrameSource;
  readonly shortOrder: ReadonlyArray<string> | undefined;
}) =>
  Effect.gen(function* (): Effect.fn.Return<FrameSpec, ParseError> {
    if (params.shortOrder === undefined) {
      return { format: "landscape", source: params.source };
    }
    yield* refuse(
      shortUpdateProblem(
        params.entry,
        params.shortOrder.indexOf(params.clipMockupId) + 1
      )
    );
    return { format: "short", scene: "code", source: params.source };
  });

/** `move`: a Short's first moment stays its Camera moment. */
export const requireMoveKeepsShortOrder = (
  row: { readonly id: string; readonly videoId: string },
  placement: ClipMockupPlacement
) =>
  Effect.gen(function* () {
    if (!(yield* isShortVideo(row.videoId))) return;
    const { items, rest, at } = yield* timelineAt(
      row.videoId,
      placement,
      row.id
    );
    const beforeId = at === -1 ? null : (rest[at]?.id ?? null);
    yield* refuse(shortMoveProblem(items, row.id, beforeId));
  });

/**
 * `delete`, of one Clip Mockup or many, from one Video or several: a Short's
 * Camera Clip Mockup goes once a Clip sits before the Code moments, or with
 * every Code moment left. Each Video's format is read once.
 */
export const requireDeleteKeepsShortOrder = (
  rows: ReadonlyArray<{ readonly id: string; readonly videoId: string }>
) =>
  Effect.forEach(
    [...Map.groupBy(rows, (r) => r.videoId)],
    ([videoId, group]) =>
      Effect.gen(function* () {
        if (!(yield* isShortVideo(videoId))) return;
        yield* refuse(
          shortDeleteProblem(
            yield* shortMomentsOf(videoId),
            group.map((r) => r.id)
          )
        );
      }),
    { discard: true }
  );
