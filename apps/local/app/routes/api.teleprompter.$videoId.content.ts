/**
 * What the teleprompter puts on the glass, for one video: its title, its
 * Setup Instructions and its Animatic lines grouped by Chapter (the shared
 * Animatic lines read). Polled every few seconds so edits made in the main
 * window appear without a reload. Never the Old Script.
 */
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { loadAnimaticLines } from "@/services/animatic-lines.server";
import { makeLoader } from "@/services/route-action.server";
import { Effect } from "effect";

export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.gen(function* () {
      const videoId = params.videoId ?? "";
      const videoOps = yield* VideoOperationsService;
      const [video, animatic] = yield* Effect.all(
        [videoOps.getVideoWithLessonById(videoId), loadAnimaticLines(videoId)],
        { concurrency: "unbounded" }
      );
      return {
        title: video.title,
        setupInstructions: video.setupInstructions ?? "",
        animatic,
      };
    }),
});
