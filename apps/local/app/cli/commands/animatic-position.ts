import { Effect, Option } from "effect";
import type { ClipMockupPlacement } from "@/services/db-clip-mockup-operations.server";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { notFound, parseError } from "@/cli/helpers";

/**
 * Resolve `clip-mockup add` / `move`'s `--before`, `--after` or `--chapter`
 * into where the Clip Mockups go on their Video's timeline (ADR 0066, mattpocock/personal-wiki#1048), which
 * Clips, Chapters and Clip Mockups share. `--before X` lands right before X;
 * `--after X` right after X, before whatever follows X; X may be any Clip,
 * Chapter or Clip Mockup of the Video. `--chapter C` lands after Chapter C's
 * last item; none of them, at the end of the Video.
 *
 * An anchor that is not on this Video's timeline (unknown, archived, or on
 * another Video) is a not-found (exit 2). `excludeId` is the row being moved,
 * never its own anchor.
 */
export const resolveClipMockupPlacement = (params: {
  readonly verb: "add" | "move";
  readonly videoId: string;
  readonly before: Option.Option<string>;
  readonly after: Option.Option<string>;
  readonly chapter: Option.Option<string>;
  readonly excludeId?: string;
}) =>
  Effect.gen(function* () {
    const given = [
      ["--before", params.before],
      ["--after", params.after],
      ["--chapter", params.chapter],
    ] as const;
    const set = given.filter(([, v]) => Option.isSome(v)).map(([f]) => f);
    if (set.length > 1) {
      return yield* parseError(
        `${params.verb} takes one of --before, --after or --chapter, not ${set.join(" and ")}`,
        "clipMockup"
      );
    }

    if (Option.isSome(params.chapter)) {
      const placement: ClipMockupPlacement = {
        type: "end-of-chapter",
        chapterId: params.chapter.value,
      };
      return placement;
    }
    const anchor = Option.orElse(params.before, () => params.after);
    if (Option.isNone(anchor)) {
      const placement: ClipMockupPlacement = { type: "end" };
      return placement;
    }

    const items = yield* (yield* ClipOperationsService).listTimelineOrder(
      params.videoId
    );
    const onTimeline = items.some(
      (item) => item.id === anchor.value && item.id !== params.excludeId
    );
    if (!onTimeline) return yield* notFound("timelineItem", anchor.value);
    const placement: ClipMockupPlacement = {
      type: Option.isSome(params.before) ? "before" : "after",
      itemId: anchor.value,
    };
    return placement;
  });
