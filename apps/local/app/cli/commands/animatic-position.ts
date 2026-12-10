import { Effect, Option } from "effect";
import {
  ClipMockupOperationsService,
  type ClipMockupPlacement,
} from "@/services/db-clip-mockup-operations.server";
import { notFound, parseError } from "@/cli/helpers";

/**
 * Resolve `clip-mockup move`'s `--before`, `--after` or `--chapter` into where
 * the Clip Mockup goes on its Video's timeline (ADR 0066). `--before X` lands
 * it right before X; `--after X` right after X, before whatever follows X;
 * `--chapter C` after Chapter C's last item; none of them, at the end of the
 * Video.
 * `excludeId` is the row being moved, never its own anchor.
 */
export const resolveClipMockupPlacement = (params: {
  readonly videoId: string;
  readonly before: Option.Option<string>;
  readonly after: Option.Option<string>;
  readonly chapter: Option.Option<string>;
  readonly excludeId: string;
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
        `move takes one of --before, --after or --chapter, not ${set.join(" and ")}`,
        "clipMockup"
      );
    }
    if (set.length === 0) {
      const placement: ClipMockupPlacement = { type: "end" };
      return placement;
    }

    if (Option.isSome(params.chapter)) {
      const placement: ClipMockupPlacement = {
        type: "end-of-chapter",
        chapterId: params.chapter.value,
      };
      return placement;
    }

    const svc = yield* ClipMockupOperationsService;
    const items = yield* svc.listAnimaticOrder(params.videoId);
    const anchor = Option.getOrElse(
      Option.orElse(params.before, () => params.after),
      () => ""
    );
    const target = items.find(
      (item) =>
        item.type === "clipMockup" &&
        item.id === anchor &&
        item.id !== params.excludeId
    );
    if (target === undefined) return yield* notFound("clipMockup", anchor);
    const placement: ClipMockupPlacement = {
      type: Option.isSome(params.before) ? "before" : "after",
      clipMockupId: target.id,
    };
    return placement;
  });
