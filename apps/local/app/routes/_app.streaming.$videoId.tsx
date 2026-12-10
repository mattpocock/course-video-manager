import { useMemo } from "react";
import { redirect } from "react-router";
import { Effect } from "effect";
import { VideoEditor } from "@/features/video-editor/video-editor";
import { useVideoEditorWiring } from "@/features/video-editor/use-video-editor-wiring";
import { StreamingLayout } from "@/features/streaming/streaming-layout";
import {
  loadVideoEditor,
  type VideoEditorLoaderData,
} from "@/services/video-editor-loader.server";
import { makeLoader } from "@/services/route-action.server";
import {
  cardBrowserPath,
  chatHighlightsUnavailable,
} from "@/services/card-browser.server";
import { installLocationRepoRoot } from "@/packages/env";
import { ThumbnailOperationsService } from "@/services/db-thumbnail-operations.server";
import type { Route } from "./+types/_app.streaming.$videoId";

export const handle = { fullscreen: true };

export const meta: Route.MetaFunction = () => [{ title: "CVM - Streaming" }];

/**
 * The Streaming tab for one Landscape Video: the video editor's wiring
 * (`loadVideoEditor`) in the stream studio's layout. A Short is never
 * streamed: its URL goes back to the Video picker. The Video's thumbnails
 * are what a Broadcast's thumbnail is picked from. The Video Files read is
 * awaited here rather than streamed after the page, which keeps the run in
 * `makeLoader`.
 */
export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.gen(function* () {
      const { fsData, ...data } = yield* loadVideoEditor(params.videoId!);
      if (data.video.format !== "landscape") {
        return yield* Effect.die(redirect("/streaming"));
      }
      const thumbnails = yield* ThumbnailOperationsService;
      const videoThumbnails = yield* thumbnails.getThumbnailsByVideoId(
        params.videoId!
      );
      return {
        ...data,
        fsData: yield* fsData,
        thumbnails: videoThumbnails.map((t) => ({
          id: t.id,
          selectedForUpload: t.selectedForUpload,
        })),
        highlightsUnavailable: chatHighlightsUnavailable(
          cardBrowserPath(installLocationRepoRoot())
        ),
      };
    }),
});

export default function Component(props: Route.ComponentProps) {
  return <StreamingStudio {...props} key={props.loaderData.video.id} />;
}

const StreamingStudio = (props: Route.ComponentProps) => {
  const loaderData = useMemo(
    (): VideoEditorLoaderData => ({
      ...props.loaderData,
      fsData: Promise.resolve(props.loaderData.fsData),
    }),
    [props.loaderData]
  );
  const wiring = useVideoEditorWiring(loaderData, { filming: true });
  const { id, title, description } = props.loaderData.video;
  const { thumbnails } = props.loaderData;
  const newBroadcastVideo = useMemo(
    () => ({ id, title, description, thumbnails }),
    [id, title, description, thumbnails]
  );

  return (
    <VideoEditor
      {...wiring}
      replay={false}
      layout={() => (
        <StreamingLayout
          highlightsUnavailable={props.loaderData.highlightsUnavailable}
          video={newBroadcastVideo}
        />
      )}
    />
  );
};
