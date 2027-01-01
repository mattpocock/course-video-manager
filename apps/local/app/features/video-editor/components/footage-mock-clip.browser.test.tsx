import { fromPartial } from "@total-typescript/shoehorn";
import { page, userEvent } from "@vitest/browser/context";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { UploadProvider } from "@/features/upload-manager/upload-context";
import { removeStoredByPrefix } from "@/hooks/use-local-storage";
import type { VideoEditorLoaderData } from "@/services/video-editor-loader.server";
import { FakeEventSource } from "@/test-utils/fake-event-source";
import { useVideoEditorWiring } from "../use-video-editor-wiring";
import { VideoEditor } from "../video-editor";
import { ClipTimeline } from "./clip-timeline";
import { VideoPlayerPanel } from "./video-player-panel";

type LoadedItem = VideoEditorLoaderData["items"][number];

const opening =
  "First phrase words are spoken here at the very start of the clip";
const closing = "and closing";

const spoken = (from: number, text: string) =>
  text.split(" ").map((word, index) => ({
    start: from + index * 0.1,
    end: from + index * 0.1 + 0.08,
    text: word,
  }));

const clip = (id: string, text: string, start: number, end: number) =>
  fromPartial<LoadedItem>({
    type: "clip",
    data: {
      id,
      videoFilename: `${id}.mp4`,
      sourceStartTime: start,
      sourceEndTime: end,
      text,
      transcriptionStatus: "done",
      zoomType: "none",
      pauseType: "none",
      webLinks: [],
      layers: [],
    },
  });

const nextMoment = "The planned moment after the missing take";

const loaderData = (): VideoEditorLoaderData =>
  fromPartial<VideoEditorLoaderData>({
    video: { id: "v1", format: "landscape", title: "Video", rev: 1 },
    items: [
      clip("gone", `${opening} ${closing}`, 10, 11.5),
      fromPartial<LoadedItem>({
        type: "clipMockup",
        data: {
          id: "m1",
          line: nextMoment,
          imagePath: "m1.png",
          audioPath: null,
          voiceStatus: "pending",
          voiceError: null,
          durationSeconds: 2,
        },
      }),
    ],
    clipMockupFiles: {
      m1: { imageMissing: true, audioMissing: true, speechStartSeconds: 0 },
    },
    clipIdsWithTranscriptWords: ["gone"],
    jobEventCursor: 0,
    whiteNoiseAssetPath: "/white-noise.mp4",
    lastPassedCalibration: null,
    checkedAtMs: 0,
    fsData: new Promise(() => {}),
    previousVideoClips: [],
    videoCount: 1,
    referenceCandidates: [],
    animatic: [],
    chapterPlan: null,
    overlays: [],
    footageNotFound: {
      gone: {
        headline: "Footage not found on any Storage Root",
        path: "gone.mp4",
        remountCommands: [],
        words: [...spoken(0.1, opening), ...spoken(1, closing)],
      },
    },
    previewGainDb: {},
    hasScript: false,
  });

function Editor() {
  const wiring = useVideoEditorWiring(loaderData(), {
    filming: false,
    onFilmingChange: () => {},
  });
  return (
    <VideoEditor
      {...wiring}
      replay
      layout={() => (
        <>
          <ClipTimeline />
          <VideoPlayerPanel />
        </>
      )}
    />
  );
}

const mount = () =>
  render(
    <RouterProvider
      router={createMemoryRouter([
        {
          path: "/",
          element: (
            <UploadProvider>
              <Editor />
            </UploadProvider>
          ),
        },
        { path: "*", loader: () => null },
      ])}
    />
  );

beforeEach(async () => {
  removeStoredByPrefix(["video-editor:"]);
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("fetch", async () => new Response("{}"));
  await page.viewport(1400, 900);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const mock = () => page.getByTestId("footage-mock");
const missingClip = () =>
  page.getByRole("button", { name: new RegExp(closing) });

it("plays a Clip with no Footage as a labelled, subtitled mock, then moves on", async () => {
  mount();
  await missingClip().click();
  await userEvent.keyboard("{Enter}");

  await expect.element(mock()).toHaveTextContent("Footage not found");
  await expect.element(mock()).toHaveTextContent(opening);
  await expect.element(mock()).toHaveTextContent(closing);
  await expect
    .element(page.getByTestId("clip-mockup-player"))
    .toHaveTextContent(nextMoment);
  await expect.element(mock()).not.toBeInTheDocument();
});

it("scrubbing a mock Clip moves its subtitle to the words spoken there", async () => {
  mount();
  await missingClip().click();

  await expect.element(mock()).toHaveTextContent("Footage not found");
  await page.getByRole("slider", { name: "Playhead" }).fill("11.2");

  await expect.element(mock()).toHaveTextContent(closing);
  await expect.element(mock()).not.toHaveTextContent(opening);
});
