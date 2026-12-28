import { useMemo } from "react";
import { VideoEditor } from "@/features/video-editor/video-editor";
import { ChapterPlanContext } from "@/features/chapter-learning-goals/chapter-learning-goals-context";
import { EditorLayout } from "@/features/video-editor/components/editor-layout";
import { useVideoEditorWiring } from "@/features/video-editor/use-video-editor-wiring";
import { SectionReviewProvider } from "@/features/video-editor/section-review/section-review-context";
import { useFilming } from "@/features/video-editor/filming-toggle";
import {
  loadVideoEditor,
  type VideoEditorLoaderData,
} from "@/services/video-editor-loader.server";
import { runtimeLive } from "@/services/layer.server";
import { Effect } from "effect";
import { makeLoader } from "@/services/route-action.server";
import { useRouteLoaderData } from "react-router";
import { getBackButtonUrl } from "@/features/video-editor/video-editor-selectors";
import { BranchBar } from "@/features/branch-bar/branch-bar";
import { NameYourBranch } from "@/features/branch-bar/name-your-branch";
import { MAIN_BRANCH_NAME } from "@cvm/core/services/commit";
import type { loader as parentLoader } from "./_app.videos.$videoId";
import type { Route } from "./+types/_app.videos.$videoId.edit";

export const handle = { fullscreen: true, hideParentHeader: true };

export const loader = makeLoader({
  effect: ({ params }) =>
    Effect.map(
      loadVideoEditor(params.videoId!),
      (data): VideoEditorLoaderData => ({
        ...data,
        fsData: runtimeLive.runPromise(data.fsData),
      })
    ),
});

export default function Component(props: Route.ComponentProps) {
  return <ComponentInner {...props} key={props.loaderData.video.id} />;
}

type ParentLoaderData = Awaited<ReturnType<typeof parentLoader>>;

export const ComponentInner = (props: Route.ComponentProps) => {
  const parentData = useRouteLoaderData("routes/_app.videos.$videoId") as
    ParentLoaderData | undefined;

  const navigation = useMemo(() => {
    if (!parentData) return undefined;
    const breadcrumb = parentData.isStandalone
      ? parentData.videoTitle
      : `${parentData.sectionPath}/${parentData.lessonPath}/${parentData.videoTitle}`;
    return {
      backButtonUrl: getBackButtonUrl(
        parentData.repoId,
        parentData.lessonId,
        parentData.format,
        parentData.branchParam
      ),
      breadcrumb,
      nextVideoId: parentData.nextVideoId,
      previousVideoId: parentData.previousVideoId,
      showTabSwitcher: parentData.videoFormat !== "short",
      videoId: parentData.videoId,
      lessonId: parentData.lessonId,
    };
  }, [parentData]);

  const onMain = parentData?.branchParam === MAIN_BRANCH_NAME;
  const [filming, setFilming] = useFilming();
  const wiring = useVideoEditorWiring(
    props.loaderData,
    onMain ? { filming: false } : { filming, onFilmingChange: setFilming }
  );

  return (
    <ChapterPlanContext.Provider value={props.loaderData.chapterPlan}>
      <SectionReviewProvider
        videoId={props.loaderData.video.id}
        filming={filming}
      >
        <VideoEditor
          {...wiring}
          replay
          layout={({ sidePanel }) => (
            <EditorLayout
              navigation={navigation}
              sidePanel={sidePanel}
              controls={
                onMain ? (
                  <NameYourBranch
                    on={{ kind: "video", videoId: props.loaderData.video.id }}
                  />
                ) : undefined
              }
              banner={
                <BranchBar
                  address={{
                    kind: "video",
                    videoId: props.loaderData.video.id,
                  }}
                  className="rounded-md border"
                />
              }
            />
          )}
        />
      </SectionReviewProvider>
    </ChapterPlanContext.Provider>
  );
};
