import { fromPartial } from "@total-typescript/shoehorn";
import {
  createMemoryRouter,
  RouterProvider,
  useLoaderData,
} from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { UploadProvider } from "@/features/upload-manager/upload-context";
import { delay } from "@/packages/clock";
import { FakeEventSource } from "@/test-utils/fake-event-source";
import type { VideoEditorLoaderData } from "@/services/video-editor-loader.server";
import { ClipTimeline } from "./components/clip-timeline";
import { CLIP_MOCKUPS_POLL_MS } from "./clip-mockups-poll";
import type { CvmRecorderMessage } from "./cvm-recorder-wire";
import { useVideoEditorWiring } from "./use-video-editor-wiring";
import { VideoEditor } from "./video-editor";

const VIDEO_ID = "v1";
const RECORDER_EVENTS = `/api/videos/${VIDEO_ID}/recorder/events`;
const SIGNATURE = `/api/videos/${VIDEO_ID}/clip-mockups-signature`;

type ServerItem = VideoEditorLoaderData["items"][number];
type ServerClipMockup = Extract<ServerItem, { type: "clipMockup" }>["data"];

const clipMockup = (
  id: string,
  line: string,
  row: Partial<ServerClipMockup> = {}
): ServerItem =>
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
      ...row,
    },
  });

const chapter: ServerItem = fromPartial({
  type: "chapter",
  data: { id: "ch", name: "Opening", rev: 0 },
});

let server: { items: ServerItem[]; signature: string; loads: number };

const loadVideoEditor = (): VideoEditorLoaderData => {
  server.loads++;
  return fromPartial<VideoEditorLoaderData>({
    video: { id: VIDEO_ID, format: "landscape", title: "Video", rev: 1 },
    items: server.items,
    clipMockupFiles: {},
    clipMockupsSignature: server.signature,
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
};

const fetchMock = vi.fn(async (url: string) =>
  Response.json(url === SIGNATURE ? { signature: server.signature } : {})
);

function EditRoute() {
  const wiring = useVideoEditorWiring(
    useLoaderData<() => VideoEditorLoaderData>(),
    { filming: true }
  );
  return <VideoEditor {...wiring} replay layout={() => <ClipTimeline />} />;
}

beforeEach(() => {
  FakeEventSource.reset();
  fetchMock.mockClear();
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const mount = (items: ServerItem[]) => {
  server = { items, signature: "first", loads: 0 };
  const router = createMemoryRouter(
    [
      {
        path: "/",
        loader: loadVideoEditor,
        element: (
          <UploadProvider>
            <EditRoute />
          </UploadProvider>
        ),
      },
    ],
    { initialEntries: ["/"] }
  );
  return render(<RouterProvider router={router} />);
};

const serverNowHas = (items: ServerItem[]) => {
  server = { ...server, items, signature: "second" };
};

const polls = () =>
  fetchMock.mock.calls.filter(([url]) => url === SIGNATURE).length;

it("shows Clip Mockups written elsewhere, with their run times, and keeps the selection", async () => {
  const screen = mount([chapter, clipMockup("m1", "The first line")]);
  const first = screen.getByRole("button", { name: /Clip Mockup 1/ });
  await first.click();
  await expect.element(first).toHaveClass("outline-ring");

  serverNowHas([
    chapter,
    clipMockup("m0", "A new opening", {
      voiceStatus: "ready",
      durationSeconds: 61,
    }),
    clipMockup("m1", "The first line, rewritten", {
      voiceStatus: "ready",
      durationSeconds: 9,
    }),
  ]);

  const rewritten = screen.getByRole("button", {
    name: /The first line, rewritten/,
  });
  await expect.element(rewritten, { timeout: 8000 }).toBeVisible();
  await expect.element(rewritten).toHaveClass("outline-ring");
  await expect.element(rewritten).toHaveTextContent("1:01 · Clip Mockup");
  await expect
    .element(screen.getByRole("button", { name: /A new opening/ }))
    .toHaveTextContent("0:00 · Clip Mockup");
  await expect
    .element(screen.getByRole("button", { name: /Opening.*1:10/ }))
    .toBeVisible();
});

it("loads the Video once while nothing changes, and stops asking while a take records", async () => {
  const screen = mount([clipMockup("m1", "The first line")]);
  await expect.element(screen.getByText("The first line")).toBeVisible();
  await vi.waitUntil(() => polls() >= 2, { timeout: 8000 });
  expect(server.loads).toBe(1);

  const recording: CvmRecorderMessage = {
    type: "recording-started",
    recordingSessionId: "s1",
    silenceLength: "short",
    micFile: "mic.mkv",
  };
  FakeEventSource.at(RECORDER_EVENTS).emit(recording.type, recording);
  await delay(200);
  const asked = polls();
  await delay(CLIP_MOCKUPS_POLL_MS * 1.5);

  expect(polls()).toBe(asked);
});
