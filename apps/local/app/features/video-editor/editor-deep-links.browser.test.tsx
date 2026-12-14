import { fromPartial } from "@total-typescript/shoehorn";
import {
  createMemoryRouter,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { UploadProvider } from "@/features/upload-manager/upload-context";
import { FakeEventSource } from "@/test-utils/fake-event-source";
import type { VideoEditorLoaderData } from "@/services/video-editor-loader.server";
import { ClipTimeline } from "./components/clip-timeline";
import { SectionReviewProvider } from "./section-review/section-review-context";
import { useVideoEditorWiring } from "./use-video-editor-wiring";
import { VideoEditor } from "./video-editor";

const VIDEO_ID = "v1";

type ServerItem = VideoEditorLoaderData["items"][number];

const clipMockup = (id: string, line: string): ServerItem =>
  fromPartial({
    type: "clipMockup",
    data: {
      id,
      line,
      imagePath: `${id}.png`,
      audioPath: null,
      voiceStatus: "pending",
      voiceError: null,
      durationSeconds: null,
    },
  });

const ITEMS = [
  clipMockup("m1", "The first line"),
  clipMockup("m2", "The second line"),
];

const loadVideoEditor = (): VideoEditorLoaderData =>
  fromPartial<VideoEditorLoaderData>({
    video: { id: VIDEO_ID, format: "landscape", title: "Video", rev: 1 },
    items: ITEMS,
    clipMockupFiles: {},
    clipMockupsSignature: "first",
    clipIdsWithTranscriptWords: [],
    jobEventCursor: 0,
    whiteNoiseAssetPath: "/white-noise.mp4",
    lastPassedCalibration: null,
    checkedAtMs: 0,
    fsData: new Promise(() => {}),
    previousVideoClips: [],
    videoCount: 1,
    referenceCandidates: [],
    animatic: [],
    overlays: [],
    footageNotFound: {},
    previewGainDb: {},
    hasScript: false,
  });

const loadSectionReview = () => ({
  neighbours: {
    previousVideoId: null,
    nextVideoId: null,
    sectionStartVideoId: null,
    previousSectionVideoId: null,
    nextSectionVideoId: null,
  },
  sectionAround: null,
  comments: [
    {
      id: "cm1",
      clipMockupId: "m2",
      chapterId: null,
      body: "Shorter, please",
    },
  ],
});

function EditRoute() {
  const wiring = useVideoEditorWiring(
    useLoaderData<() => VideoEditorLoaderData>(),
    { filming: false }
  );
  return (
    <SectionReviewProvider videoId={VIDEO_ID} filming={false}>
      <VideoEditor {...wiring} replay layout={() => <ClipTimeline />} />
    </SectionReviewProvider>
  );
}

beforeEach(() => {
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ signature: "first" }))
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const openEditorAt = (search: string) => {
  const router = createMemoryRouter(
    [
      {
        path: "/videos/:videoId/edit",
        loader: loadVideoEditor,
        element: (
          <UploadProvider>
            <EditRoute />
          </UploadProvider>
        ),
      },
      {
        path: "/api/videos/:videoId/section-review",
        loader: loadSectionReview,
      },
    ],
    { initialEntries: [`/videos/${VIDEO_ID}/edit${search}`] }
  );
  return render(<RouterProvider router={router} />);
};

it("selects the Clip Mockup a copied link names", async () => {
  const screen = openEditorAt("?clip-mockup=m2");

  await expect
    .element(screen.getByRole("button", { name: /The second line/ }))
    .toHaveClass("outline-ring");
  await expect
    .element(screen.getByRole("button", { name: /The first line/ }))
    .not.toHaveClass("outline-ring");
});

it("selects the Clip Mockup a copied Comment link was left on, and opens its thread", async () => {
  const screen = openEditorAt("?clip-mockup-comment=cm1");

  await expect
    .element(screen.getByRole("button", { name: /The second line/ }))
    .toHaveClass("outline-ring");
  await expect.element(screen.getByText("Shorter, please")).toBeVisible();
});
