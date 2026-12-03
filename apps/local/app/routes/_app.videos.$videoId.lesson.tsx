"use client";

export const handle = { fullscreen: true };

import {
  loadVideoPostingContext,
  loadWriterContext,
} from "@/services/video-posting-context.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { runtimeLive } from "@/services/layer.server";
import { makeLoader } from "@/services/route-action.server";
import { Effect } from "effect";
import { useState } from "react";
import { useRevalidator } from "react-router";
import type { WriterContextData } from "@/services/video-posting-context.server";
import { VideoFilePasteModal } from "@/components/video-file-paste-modal";
import type { Route } from "./+types/_app.videos.$videoId.lesson";
import { LessonPage } from "@/features/video-posting/lesson-page";
import { useWriterContext } from "@/features/article-writer/use-writer-context";

export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.gen(function* () {
      const videoId = params.videoId!;
      const videoOps = yield* VideoOperationsService;
      const video = yield* videoOps.getVideoWithLessonById(videoId);
      const ctx = yield* loadVideoPostingContext(videoId);
      const writerContextPromise: Promise<WriterContextData> =
        runtimeLive.runPromise(loadWriterContext(videoId));
      return {
        ...ctx,
        // A Standalone Video has a Body too: its Article (issue #2509).
        isStandalone: !video.lesson,
        videoBody: video.body,
        videoDescription: video.description,
        videoRev: video.rev,
        writerContextPromise,
      };
    }),
});

export default function LessonPostPage(props: Route.ComponentProps) {
  const { videoId } = props.params;
  const {
    files,
    isStandalone,
    videoBody,
    videoDescription,
    videoRev,
    writerContextPromise,
  } = props.loaderData;

  const writerContext = useWriterContext(writerContextPromise);
  const revalidator = useRevalidator();

  const [isPasteModalOpen, setIsPasteModalOpen] = useState(false);

  return (
    <>
      <div className="flex-1 flex overflow-hidden h-full">
        <div className="flex-1 flex flex-col p-6 overflow-y-auto scrollbar scrollbar-track-transparent scrollbar-thumb-muted hover:scrollbar-thumb-muted-foreground">
          <LessonPage
            videoId={videoId}
            isStandalone={isStandalone}
            body={videoBody}
            description={videoDescription}
            rev={videoRev}
            writerContext={writerContext}
            onAddFileFromClipboard={() => setIsPasteModalOpen(true)}
          />
        </div>
      </div>

      <VideoFilePasteModal
        videoId={videoId}
        open={isPasteModalOpen}
        onOpenChange={setIsPasteModalOpen}
        existingFiles={files}
        onFileCreated={() => {
          // Refresh the writer context so the new file shows in Repo Files.
          revalidator.revalidate();
        }}
      />
    </>
  );
}
