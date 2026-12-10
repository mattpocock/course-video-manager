import { fromPartial } from "@total-typescript/shoehorn";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { UploadProvider } from "@/features/upload-manager/upload-context";
import {
  readStored,
  removeStoredByPrefix,
  writeStored,
} from "@/hooks/use-local-storage";
import { delay } from "@/packages/clock";
import { FakeEventSource } from "@/test-utils/fake-event-source";
import type { VideoEditorLoaderData } from "@/services/video-editor-loader.server";
import { FilmingToggle } from "./components/filming-toggle";
import type { CvmRecorderMessage } from "./cvm-recorder-wire";
import { FILMING_STORAGE_KEY, useFilming } from "./filming-toggle";
import { useVideoEditorWiring } from "./use-video-editor-wiring";
import { VideoEditor } from "./video-editor";

const VIDEO_ID = "v1";
const RECORDER_EVENTS = `/api/videos/${VIDEO_ID}/recorder/events`;

let streamDeckSocketsOpened = 0;
class FakeWebSocket {
  constructor(_url: string) {
    streamDeckSocketsOpened++;
  }
  addEventListener() {}
  send() {}
  close() {}
}

const fetchMock = vi.fn(async (_url: string) => new Response("{}"));

const loaderData = (): VideoEditorLoaderData =>
  fromPartial<VideoEditorLoaderData>({
    video: { id: VIDEO_ID, format: "landscape", title: "Video", rev: 1 },
    items: [],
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

function EditRouteWiredAsTheAppDoes() {
  const [filming, setFilming] = useFilming();
  const wiring = useVideoEditorWiring(loaderData(), {
    filming,
    onFilmingChange: setFilming,
  });
  return <VideoEditor {...wiring} replay layout={() => <FilmingToggle />} />;
}

beforeEach(() => {
  streamDeckSocketsOpened = 0;
  FakeEventSource.reset();
  removeStoredByPrefix([FILMING_STORAGE_KEY]);
  fetchMock.mockClear();
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("WebSocket", FakeWebSocket);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const mount = () => {
  const router = createMemoryRouter([
    {
      path: "/",
      element: (
        <UploadProvider>
          <EditRouteWiredAsTheAppDoes />
        </UploadProvider>
      ),
    },
  ]);
  return render(<RouterProvider router={router} />);
};

const recorderStreamOpen = () => FakeEventSource.opened.has(RECORDER_EVENTS);

const teleprompterPopupIsAnswered = async (): Promise<boolean> => {
  const popup = new BroadcastChannel("cvm-teleprompter");
  let answered = false;
  popup.onmessage = (event: MessageEvent<{ type: string }>) => {
    if (event.data.type === "editorState") answered = true;
  };
  popup.postMessage({ type: "hello" });
  await delay(100);
  popup.close();
  return answered;
};

it("in a fresh browser, opens no Stream Deck socket, recorder stream or teleprompter link", async () => {
  const screen = mount();
  const toggle = screen.getByRole("switch");

  await expect.element(toggle).toHaveAttribute("aria-checked", "false");
  expect(streamDeckSocketsOpened).toBe(0);
  expect(recorderStreamOpen()).toBe(false);
  expect(await teleprompterPopupIsAnswered()).toBe(false);
});

it("turning Filming on mounts the machinery without a reload, and the browser remembers it", async () => {
  const screen = mount();
  const toggle = screen.getByRole("switch");

  await toggle.click();

  await expect.element(toggle).toHaveAttribute("aria-checked", "true");
  expect(streamDeckSocketsOpened).toBeGreaterThan(0);
  expect(recorderStreamOpen()).toBe(true);
  expect(await teleprompterPopupIsAnswered()).toBe(true);
  expect(readStored(FILMING_STORAGE_KEY)).toBe("true");
});

it("refuses to turn Filming off mid-Recording-Session, so the session is not stopped", async () => {
  writeStored(FILMING_STORAGE_KEY, "true");
  const screen = mount();
  const toggle = screen.getByRole("switch");
  await expect.element(toggle).toHaveAttribute("aria-checked", "true");
  const recording: CvmRecorderMessage = {
    type: "recording-started",
    recordingSessionId: "s1",
    silenceLength: "short",
    micFile: "mic.mkv",
  };
  FakeEventSource.at(RECORDER_EVENTS).emit(recording.type, recording);

  await toggle.click();

  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent(
      "Stop the Recording Session before turning Filming off."
    );
  await expect.element(toggle).toHaveAttribute("aria-checked", "true");
  expect(recorderStreamOpen()).toBe(true);
  const stops = fetchMock.mock.calls.filter(([url]) =>
    url.includes("/recorder/stop")
  );
  expect(stops).toEqual([]);
});
