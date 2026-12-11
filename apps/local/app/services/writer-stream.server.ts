import { Effect } from "effect";
import { groupCommentsByParent } from "@/features/animatic/animatic-lines";
import { ClipMockupCommentOperationsService } from "@/services/db-clip-mockup-comment-operations.server";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import type { TranscriptClipMockup } from "@/lib/transcript-builder";

export const loadWriterStreamMockups = (videoId: string) =>
  Effect.gen(function* () {
    const clipMockupOps = yield* ClipMockupOperationsService;
    const commentOps = yield* ClipMockupCommentOperationsService;

    const [clipMockups, comments] = yield* Effect.all(
      [
        clipMockupOps.listClipMockupsByVideoId(videoId),
        commentOps.listClipMockupCommentsByVideoId(videoId),
      ],
      { concurrency: "unbounded" }
    );

    const byParent = groupCommentsByParent(comments);
    const commentsOf = (id: string): readonly string[] =>
      (byParent.get(id) ?? []).map((c) => c.body);

    return {
      clipMockups: clipMockups.map((m): TranscriptClipMockup => ({
        order: m.order,
        line: m.line,
        comments: commentsOf(m.id),
      })),
      withChapterComments: <C extends { id: string }>(chapters: readonly C[]) =>
        chapters.map((chapter) => ({
          ...chapter,
          comments: commentsOf(chapter.id),
        })),
    };
  });
