import { afterEach, describe, expect, it, vi } from "vitest";
import { Effect } from "effect";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { clipMockups, videos as videosTable } from "@/db/schema";
import { CoursePublishService } from "@/services/course-publish-service";
import { STORAGE_FOLDERS } from "@/packages/storage";
import {
  finishedVideosDir,
  setupPublishServiceTests,
  setupPublishableCourse as setup,
  testDb,
  type FakeRenderRun,
} from "./course-publish-service-test-setup";
import { clipMockupHoldSeconds } from "./export-timeline-plan";
import { assertUnder } from "./assert-under";

setupPublishServiceTests();

const storageRoot = () => path.dirname(finishedVideosDir);

afterEach(() => {
  vi.unstubAllEnvs();
});

const giveClipMockups = async (
  videoId: string,
  mockups: ReadonlyArray<{
    order: string;
    name: string;
    voiced?: boolean;
    frameOnDisk?: boolean;
  }>
) => {
  vi.stubEnv("STORAGE_ROOTS", storageRoot());
  const [video] = await testDb
    .select({ lineageId: videosTable.lineageId })
    .from(videosTable)
    .where(eq(videosTable.id, videoId));
  if (!video) throw new Error(`no Video ${videoId}`);
  const dir = path.join(
    storageRoot(),
    STORAGE_FOLDERS.clipMockups,
    video.lineageId
  );
  fs.mkdirSync(dir, { recursive: true });
  for (const mockup of mockups) {
    if (mockup.frameOnDisk !== false) {
      const frame = assertUnder(dir, `${mockup.name}.png`);
      fs.writeFileSync(frame, "png");
    }
    if (mockup.voiced !== false) {
      const voice = assertUnder(dir, `${mockup.name}.wav`);
      fs.writeFileSync(voice, "wav");
    }
  }
  await testDb.insert(clipMockups).values(
    mockups.map((mockup) => ({
      videoId,
      line: `The ${mockup.name} line`,
      imagePath: `${mockup.name}.png`,
      order: mockup.order,
      ...(mockup.voiced === false
        ? {
            audioPath: null,
            durationSeconds: null,
            voiceStatus: "pending" as const,
          }
        : {
            audioPath: `${mockup.name}.wav`,
            durationSeconds: 2,
            voiceStatus: "ready" as const,
          }),
    }))
  );
  return dir;
};

const exportVideo = (videoId: string) =>
  Effect.flatMap(CoursePublishService, (svc) => svc.exportVideo(videoId));

describe("CoursePublishService — one Export of Clips and Clip Mockups", () => {
  it("renders the Clips and each Clip Mockup's hold in timeline order", async () => {
    const runs: FakeRenderRun[] = [];
    const { video, run } = await setup({
      renderDurationInSeconds: (render) => {
        runs.push(render);
        return render.requestedDurationInSeconds;
      },
    });
    const dir = await giveClipMockups(video.id, [
      { order: "a0V", name: "between" },
      { order: "a2", name: "after" },
    ]);

    await run(exportVideo(video.id));

    expect(runs).toHaveLength(1);
    const [run0] = runs;
    if (!run0) throw new Error("no render ran");
    const hold = clipMockupHoldSeconds({ durationSeconds: 2, line: "" });
    expect(
      run0.segments.map((segment) =>
        segment.kind === "clipMockup"
          ? { mockup: segment.imageFile, seconds: segment.duration }
          : { clip: segment.startTime, seconds: segment.duration }
      )
    ).toEqual([
      { clip: 0, seconds: 10 },
      { mockup: path.join(dir, "between.png"), seconds: hold },
      { clip: 15, seconds: 10 },
      { mockup: path.join(dir, "after.png"), seconds: hold },
    ]);
    expect(run0.segments.at(3)).toMatchObject({
      audioFile: path.join(dir, "after.wav"),
    });
  }, 60_000);

  it("addresses the Export by its Clip Mockups too, so a new one renders it again", async () => {
    const runs: FakeRenderRun[] = [];
    const { video, run } = await setup({
      renderDurationInSeconds: (render) => {
        runs.push(render);
        return render.requestedDurationInSeconds;
      },
    });
    const clipsOnly = await run(exportVideo(video.id));
    await giveClipMockups(video.id, [{ order: "a2", name: "after" }]);

    const withMockup = await run(exportVideo(video.id));

    expect(runs).toHaveLength(2);
    expect(withMockup).not.toBe(clipsOnly);
    expect(fs.existsSync(clipsOnly)).toBe(false);
    expect(fs.existsSync(withMockup)).toBe(true);
  }, 60_000);

  it("refuses while a Clip Mockup has no voice, naming it, and renders nothing", async () => {
    const runs: FakeRenderRun[] = [];
    const { video, run } = await setup({
      renderDurationInSeconds: (render) => {
        runs.push(render);
        return render.requestedDurationInSeconds;
      },
    });
    await giveClipMockups(video.id, [
      { order: "a0V", name: "voiced" },
      { order: "a2", name: "silent", voiced: false },
    ]);

    await expect(run(exportVideo(video.id))).rejects.toThrow(
      "Clip Mockup 2: no voice yet"
    );
    expect(runs).toHaveLength(0);
  }, 60_000);

  it("refuses a Clip Mockup whose frame is on no Storage Root, naming it, and renders nothing", async () => {
    const runs: FakeRenderRun[] = [];
    const { video, run } = await setup({
      renderDurationInSeconds: (render) => {
        runs.push(render);
        return render.requestedDurationInSeconds;
      },
    });
    await giveClipMockups(video.id, [
      { order: "a2", name: "frameless", frameOnDisk: false },
    ]);

    await expect(run(exportVideo(video.id))).rejects.toThrow(
      /Clip Mockup 1's frame/
    );
    expect(runs).toHaveLength(0);
  }, 60_000);
});
