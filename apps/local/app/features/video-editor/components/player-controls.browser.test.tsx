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

const SAMPLE_RATE = 8000;
const VOICE_SECONDS = 20;

const silentWav = (): Blob => {
  const bytes = SAMPLE_RATE * VOICE_SECONDS;
  const header = new DataView(new ArrayBuffer(44));
  const text = (at: number, value: string) =>
    [...value].forEach((char, i) =>
      header.setUint8(at + i, char.charCodeAt(0))
    );
  text(0, "RIFF");
  header.setUint32(4, 36 + bytes, true);
  text(8, "WAVEfmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, SAMPLE_RATE, true);
  header.setUint32(28, SAMPLE_RATE, true);
  header.setUint16(32, 1, true);
  header.setUint16(34, 8, true);
  text(36, "data");
  header.setUint32(40, bytes, true);
  return new Blob([header, new Uint8Array(bytes).fill(128)], {
    type: "audio/wav",
  });
};

const firstMoment = "A first moment";
const opening = "The opening words of this planned moment are spoken first";
const closing = "and these closing words are only spoken at the very end";

type LoadedItem = VideoEditorLoaderData["items"][number];

const clipMockup = (id: string, line: string) =>
  fromPartial<LoadedItem>({
    type: "clipMockup",
    data: {
      id,
      line,
      imagePath: `${id}.png`,
      audioPath: `${id}.wav`,
      voiceStatus: "ready",
      voiceError: null,
      durationSeconds: VOICE_SECONDS,
    },
  });

const filmedClip = fromPartial<LoadedItem>({
  type: "clip",
  data: {
    id: "c1",
    videoFilename: "footage.mp4",
    sourceStartTime: 0,
    sourceEndTime: 5,
    text: "A filmed moment",
    transcriptionStatus: "done",
    zoomType: "none",
    pauseType: "none",
    webLinks: [],
    layers: [],
  },
});

const loaderData = (): VideoEditorLoaderData =>
  fromPartial<VideoEditorLoaderData>({
    video: { id: "v1", format: "landscape", title: "Video", rev: 1 },
    items: [
      filmedClip,
      clipMockup("m1", firstMoment),
      clipMockup("m2", `${opening}, ${closing}`),
    ],
    clipMockupFiles: Object.fromEntries(
      ["m1", "m2"].map((id) => [
        id,
        { imageMissing: false, audioMissing: false, speechStartSeconds: 0 },
      ])
    ),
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
    chapterPlan: null,
    overlays: [],
    footageNotFound: {},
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

const mount = async () => {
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
  await expect.poll(() => voicesReady).toBe(2);
};

let voicesReady = 0;

beforeEach(async () => {
  removeStoredByPrefix(["video-editor:"]);
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("fetch", async (url: string) =>
    /\/audio(\?|$)/.test(url) ? new Response(silentWav()) : new Response("{}")
  );
  voicesReady = 0;
  const createObjectURL = URL.createObjectURL.bind(URL);
  vi.spyOn(URL, "createObjectURL").mockImplementation((voice) => {
    if (voice instanceof Blob && voice.type === "audio/wav") voicesReady++;
    return createObjectURL(voice);
  });
  await page.viewport(1400, 900);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const playhead = () => page.getByRole("slider", { name: "Playhead" });
const player = () => page.getByTestId("clip-mockup-player");
const playingVoice = () =>
  [...player().element().querySelectorAll("audio")].find((a) => !a.paused) ??
  player().element().querySelector("audio");

const play = async (words: string) => {
  await page.getByRole("button", { name: new RegExp(words) }).click();
  await userEvent.keyboard("{Enter}");
  await expect.element(player()).toHaveTextContent(words);
};

it("scrubbing a playing Clip Mockup moves its voice, subtitle and row together", async () => {
  await mount();
  await play(opening);

  await playhead().fill("18");

  await expect.element(player()).toHaveTextContent(/very end/);
  await expect.element(player()).not.toHaveTextContent(opening);
  await expect.poll(() => playingVoice()?.currentTime).toBeCloseTo(18, 0);
  await expect
    .poll(() =>
      parseFloat(
        page
          .getByTestId("clip-mockup-progress")
          .element()
          .getAttribute("style")
          ?.match(/width: ([\d.]+)%/)?.[1] ?? ""
      )
    )
    .toBeCloseTo(90, 0);
});

it("a scrub with the mouse leaves the editor's keys working", async () => {
  await mount();
  await play(opening);

  await playhead().click();
  await expect.poll(() => playingVoice()?.paused).toBe(true);
  await userEvent.keyboard(" ");

  await expect.poll(() => playingVoice()?.paused).toBe(false);
  expect(playingVoice()?.currentTime).toBeGreaterThan(8);
});

const clipVideo = () => {
  const video = document.querySelector("video");
  if (!video) throw new Error("The Clip has no <video>");
  return video;
};

it("the volume and mute hold from Clip Mockup to Clip Mockup and for the Clips", async () => {
  await mount();
  await play(firstMoment);

  await page.getByRole("slider", { name: "Volume" }).fill("0.3");
  await expect.poll(() => playingVoice()?.volume).toBeCloseTo(0.3);
  await play(opening);
  await expect.poll(() => playingVoice()?.volume).toBeCloseTo(0.3);
  expect(clipVideo().volume).toBeCloseTo(0.3);

  await page.getByRole("button", { name: "Mute", exact: true }).click();
  expect(clipVideo().volume).toBe(0);
  await page.getByRole("button", { name: "Unmute" }).click();
  await expect.poll(() => playingVoice()?.volume).toBeCloseTo(0.3);
  expect(clipVideo().volume).toBeCloseTo(0.3);
});

it("fullscreen holds the Clip and Clip Mockup players alike, and the editor's keys", async () => {
  await mount();
  await play(opening);

  await page.getByRole("button", { name: "Fullscreen" }).click();

  await expect.poll(() => document.fullscreenElement).not.toBeNull();
  const fullscreen = document.fullscreenElement;
  expect(fullscreen?.contains(player().element())).toBe(true);
  expect(fullscreen?.contains(clipVideo())).toBe(true);

  await userEvent.keyboard(" ");
  await expect.poll(() => playingVoice()?.paused).toBe(true);
  await page.getByRole("button", { name: "Exit fullscreen" }).click();
  await expect.poll(() => document.fullscreenElement).toBeNull();
});
