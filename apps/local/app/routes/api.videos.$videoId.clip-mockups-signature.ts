import { Effect } from "effect";
import { makeLoader } from "@/services/route-action.server";
import { loadClipMockupsSignature } from "@/services/editor-clip-mockups.server";

export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.fromNullable(params.videoId).pipe(
      Effect.flatMap(loadClipMockupsSignature),
      Effect.map((signature) => ({ signature }))
    ),
});
