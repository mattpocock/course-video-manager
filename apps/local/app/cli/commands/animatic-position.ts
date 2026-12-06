import { Effect, Option } from "effect";
import {
  ClipMockupOperationsService,
  type ClipMockupPlacement,
} from "@/services/db-clip-mockup-operations.server";
import { notFound, parseError } from "@/cli/helpers";

/**
 * Resolve `clip-mockup move`'s `--before`, `--after` or `--chapter` into where
 * the Clip Mockup goes (ADR 0065). `--before X` lands it right before X, in
 * X's Chapter; `--after X` right after X, in X's Chapter; `--chapter C` at the
 * end of Chapter C; none of them, at the end of the Video's last Chapter.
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
    const svc = yield* ClipMockupOperationsService;
    const items = yield* svc.listAnimaticOrder(params.videoId);
    if (set.length === 0) {
      const last = items.findLast((item) => item.type === "chapter");
      if (last === undefined) {
        return yield* parseError(
          "this Video has no Chapter to move into: open one with 'cvm chapter add'",
          "clipMockup"
        );
      }
      const placement: ClipMockupPlacement = {
        type: "end-of-chapter",
        chapterId: last.id,
      };
      return placement;
    }

    if (Option.isSome(params.chapter)) {
      const placement: ClipMockupPlacement = {
        type: "end-of-chapter",
        chapterId: params.chapter.value,
      };
      return placement;
    }

    const mockups = items.flatMap((item) =>
      item.type === "clipMockup" && item.id !== params.excludeId ? [item] : []
    );
    const anchor = Option.getOrElse(
      Option.orElse(params.before, () => params.after),
      () => ""
    );
    const at = mockups.findIndex((item) => item.id === anchor);
    const target = mockups[at];
    if (target === undefined) return yield* notFound("clipMockup", anchor);
    const next = Option.isSome(params.before) ? target : mockups[at + 1];
    if (next !== undefined && next.chapterId === target.chapterId) {
      const placement: ClipMockupPlacement = {
        type: "before",
        clipMockupId: next.id,
      };
      return placement;
    }
    if (target.chapterId === null) return yield* notFound("clipMockup", anchor);
    const placement: ClipMockupPlacement = {
      type: "end-of-chapter",
      chapterId: target.chapterId,
    };
    return placement;
  });
