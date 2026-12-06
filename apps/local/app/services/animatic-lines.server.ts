import { Effect } from "effect";
import { buildAnimaticLines } from "@/features/animatic/animatic-lines";
import { ClipMockupCommentOperationsService } from "@/services/db-clip-mockup-comment-operations.server";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";

/**
 * A Video's Animatic read as lines — its Chapters, the Clip Mockups inside
 * them and their comments, from the one shared Animatic read — for the Video
 * Editor's Animatic tab, the teleprompter and the Article Writer.
 */
export const loadAnimaticLines = (videoId: string) =>
  Effect.gen(function* () {
    const clipMockupOps = yield* ClipMockupOperationsService;
    const commentOps = yield* ClipMockupCommentOperationsService;

    const [animatic, comments] = yield* Effect.all(
      [
        clipMockupOps.readAnimatic(videoId),
        commentOps.listClipMockupCommentsByVideoId(videoId),
      ],
      { concurrency: "unbounded" }
    );

    return buildAnimaticLines({
      clipMockups: animatic.clipMockups,
      chapters: animatic.chapters,
      comments,
    });
  });
