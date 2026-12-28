/**
 * Shared test setup for the Dropbox publish upload tests.
 *
 * It builds a Course whose Videos are already exported to disk, points the
 * publish code at an in-memory Dropbox fake, and hands back the helpers that
 * read what landed there. The upload tests and the Bundle-reuse tests both
 * publish the same world, so they share this file rather than each building
 * their own.
 */

import { onFixtureBranch } from "@/test-utils/fixture-branch";
import { beforeAll, afterEach } from "vitest";
import type { ManifestVideo } from "./course-publish-reuse-plan";
import { ConfigProvider, Effect, Layer } from "effect";
import { NodeContext } from "@effect/platform-node";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import {
  createFakeDropbox,
  FAKE_ACCESS_TOKEN,
} from "@/test-utils/fake-dropbox";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { LinkAuthOperationsService } from "@/services/db-link-auth-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { syncCommitBundleIntoDropbox } from "./course-publish-dropbox";
import {
  computeExportHash,
  resolveExportPath,
  type ExportClip,
} from "@/services/export-hash";
import {
  clips as clipsTable,
  videos as videosTable,
  dropboxAuth,
} from "@/db/schema";
import {
  ANNOUNCE_NOTHING,
  type PlaceholderFloor,
} from "@/packages/course-json";
import { eq } from "drizzle-orm";
import { EXPORT_HASH_RENAME_MARKER } from "./export-hash-rename";
import { nowMs, toDate } from "@/packages/clock";
import { ActingUser } from "@cvm/core/services/acting-user";

export let testDb: TestDb;
let finishedVideosDir: string;
export let fakeDropbox: ReturnType<typeof createFakeDropbox>;

/** Register the lifecycle every file that uses this setup needs. */
export function setupDropboxUploadTests() {
  beforeAll(async () => {
    const result = await createTestDb();
    testDb = result.testDb;
  });

  afterEach(() => {
    fakeDropbox?.cleanup();
  });
}

export const DROPBOX_REMOTE_PATH = "/Courses";

/** Every single-shot `files/upload` call — videos, schema, manifest, receipt. */
const isUploadRequest = (url: string) =>
  url.includes("/2/files/upload") && !url.includes("session");

/** Only the `.mp4` uploads inside a bundle. */
export const isVideoUploadRequest = (url: string, init: RequestInit) => {
  if (!isUploadRequest(url)) return false;
  const arg = (init.headers as Record<string, string> | undefined)?.[
    "Dropbox-API-Arg"
  ];
  return Boolean(arg && JSON.parse(arg).path.endsWith(".mp4"));
};

/**
 * A course with `videoCount` lessons, each holding one Video whose clips —
 * and therefore whose Export Hash and exported bytes — are unique, so every
 * Video is a distinct file in the bundle.
 */
export const setupUploads = async (opts?: {
  videoCount?: number;
  config?: Record<string, string>;
}) => {
  const videoCount = opts?.videoCount ?? 6;
  await truncateAllTables(testDb);

  fakeDropbox = createFakeDropbox();
  fakeDropbox.install();

  // `finished-videos/` on a temp Storage Root, with the Exported Video
  // rename recorded so export GC runs as it does after the switch (#2104).
  finishedVideosDir = path.join(
    fs.mkdtempSync(path.join(tmpdir(), "upload-test-videos-")),
    "finished-videos"
  );
  fs.mkdirSync(finishedVideosDir);
  fs.writeFileSync(
    path.join(finishedVideosDir, EXPORT_HASH_RENAME_MARKER),
    "{}"
  );

  await testDb.insert(dropboxAuth).values({
    accessToken: FAKE_ACCESS_TOKEN,
    refreshToken: "fake-refresh-token",
    expiresAt: toDate(nowMs() + 3600 * 1000),
  });

  const drizzleLayer = Layer.succeed(DrizzleService, testDb as any);
  const dbLayer = Layer.mergeAll(
    ActingUser.test,
    CourseOperationsService.Default,
    VideoOperationsService.Default,
    CommitOperationsService.Default,
    LessonSectionOperationsService.Default,
    LinkAuthOperationsService.Default
  ).pipe(Layer.provide(drizzleLayer));

  const runDb = <A, E>(effect: Effect.Effect<A, E, any>) =>
    Effect.runPromise(
      effect.pipe(Effect.provide(dbLayer) as any)
    ) as Promise<A>;

  const course = await runDb(
    Effect.gen(function* () {
      const courseOps = yield* CourseOperationsService;
      return yield* courseOps.createCourse({ name: "test-course" });
    })
  );

  const version = await runDb(
    Effect.gen(function* () {
      const versionOps = yield* CommitOperationsService;
      return yield* versionOps.createDraft({
        repoId: course.id,
        name: "",
      });
    })
  );

  const section = await runDb(
    Effect.gen(function* () {
      const lsOps = yield* LessonSectionOperationsService;
      const sections = yield* lsOps.createSections({
        commitId: version.id,
        sections: [{ sectionPathWithNumber: "01-intro", sectionNumber: 1 }],
      });
      return sections[0]!;
    })
  );

  const videos: Array<{ id: string; title: string; exportPath: string }> = [];

  for (let index = 0; index < videoCount; index++) {
    const number = index + 1;
    const lesson = await runDb(
      Effect.gen(function* () {
        const lsOps = yield* LessonSectionOperationsService;
        const lessons = yield* lsOps.createLessons(section.id, [
          {
            lessonPathWithNumber: `01.0${number}-lesson-${number}`,
            lessonNumber: number,
          },
        ]);
        yield* lsOps.updateLesson(
          lessons[0]!.id,
          { authoringStatus: "done" },
          "unchecked"
        );
        return lessons[0]!;
      })
    );

    const video = await runDb(
      Effect.gen(function* () {
        const videoOps = yield* VideoOperationsService;
        return yield* videoOps.createVideo(lesson.id, {
          title: `Explainer${number}`,
          originalFootagePath: `/tmp/footage${number}.mp4`,
        });
      })
    );

    await testDb
      .update(videosTable)
      .set({ body: "Video body", description: "Video description" })
      .where(eq(videosTable.id, video.id));

    // Unique clip timings per Video → unique Export Hash → unique file.
    const clipData = [
      {
        videoFilename: "/footage/recording.mp4",
        sourceStartTime: 0,
        sourceEndTime: 10 + number,
        order: "a0",
        text: "Hello world",
        pauseType: "none" as const,
      },
    ];
    await testDb
      .insert(clipsTable)
      .values(clipData.map((clip) => ({ ...clip, videoId: video.id })));

    const clips: ExportClip[] = clipData.map((clip) => ({
      videoFilename: clip.videoFilename,
      sourceStartTime: clip.sourceStartTime,
      sourceEndTime: clip.sourceEndTime,
      pauseType: "none",
      zoomType: "none",
      overlays: [],
    }));
    const exportHash = computeExportHash(clips, "landscape", [])!;
    const exportPath = resolveExportPath(
      finishedVideosDir,
      course.id,
      exportHash
    );
    // Distinct byte counts, so byte-weighted progress is observable.
    fs.writeFileSync(exportPath, `video-content-${"x".repeat(number * 8)}`);

    videos.push({ id: video.id, title: video.title, exportPath });
  }

  // `sync` lands a Commit of the seeded Draft. The Videos handed back are the
  // Commit's, so a test that edits one changes what `sync` lands.
  const { commit, videoIdMappings } = await runDb(
    Effect.flatMap(CommitOperationsService, (versionOps) =>
      onFixtureBranch(
        versionOps.commitDraft({
          courseId: course.id,
          name: "v1",
          description: "",
        })
      )
    )
  );
  const commitVideoIds = new Map(
    videoIdMappings.map((m) => [m.sourceVideoId, m.newVideoId])
  );
  const committedVideos = videos.map((video) => {
    const id = commitVideoIds.get(video.id);
    if (!id) throw new Error(`the Commit copied no Video for ${video.id}`);
    return { ...video, id };
  });

  const configLayer = Layer.setConfigProvider(
    ConfigProvider.fromMap(
      new Map([
        ["STORAGE_ROOTS", path.dirname(finishedVideosDir)],
        ["DROPBOX_REMOTE_PATH", DROPBOX_REMOTE_PATH],
        ["DROPBOX_APP_KEY", "test-dropbox-app-key"],
        ["DROPBOX_APP_SECRET", "test-dropbox-app-secret"],
        ...Object.entries(opts?.config ?? {}),
      ])
    )
  );

  const testLayer = Layer.mergeAll(
    ActingUser.test,
    CourseOperationsService.Default,
    VideoOperationsService.Default,
    CommitOperationsService.Default,
    LinkAuthOperationsService.Default,
    NodeContext.layer
  ).pipe(Layer.provide(drizzleLayer), Layer.provide(configLayer));

  const run = <A, E>(effect: Effect.Effect<A, E, any>) =>
    Effect.runPromise(
      effect.pipe(Effect.provide(testLayer) as any)
    ) as Promise<A>;

  type OnProgress = (event: "progress", data: { percentage: number }) => void;

  /**
   * Land one Commit's Bundle, the same landing a Publish ends
   * with, but with no export phase in front of it: every Video's bytes are
   * already on disk or missing.
   */
  const land = (
    commitId: string,
    onProgress?: OnProgress,
    includeTodoLessons = true,
    placeholderFloor: PlaceholderFloor = ANNOUNCE_NOTHING
  ) =>
    run(
      syncCommitBundleIntoDropbox({
        courseId: course.id,
        commitId,
        includeTodoLessons,
        placeholderFloor,
        onDetailEvent: (e) => {
          if (e.event === "progress") onProgress?.("progress", e.data);
        },
        awaitVideoReady: () => Effect.void,
      })
    );

  /** Land the Commit the setup made of the seeded Draft. */
  const sync = (
    onProgress?: OnProgress,
    includeTodoLessons = true,
    placeholderFloor: PlaceholderFloor = ANNOUNCE_NOTHING
  ) => land(commit.id, onProgress, includeTodoLessons, placeholderFloor);

  /**
   * Open a hard gap on a seeded Video by taking its `body` away. The Lesson
   * then ships as a Placeholder Lesson (at a floor that reaches it) or is
   * withheld — either way it contributes no .mp4.
   */
  const unfilm = async (videoId: string) => {
    await testDb
      .update(videosTable)
      .set({ body: null })
      .where(eq(videosTable.id, videoId));
  };

  /** Close the gap `unfilm` opened, so the Lesson ships in full again. */
  const refilm = async (videoId: string) => {
    await testDb
      .update(videosTable)
      .set({ body: "Video body" })
      .where(eq(videosTable.id, videoId));
  };

  /**
   * Make a seeded Video's Lesson a Text Lesson: take its Clips away and keep
   * its `body`. The Lesson then ships as `type: "text"` and adds no .mp4.
   */
  const unclip = async (videoId: string) => {
    await testDb.delete(clipsTable).where(eq(clipsTable.videoId, videoId));
  };

  return {
    course,
    version: commit,
    videos: committedVideos,
    run,
    land,
    sync,
    unfilm,
    refilm,
    unclip,
  };
};

/** A Lesson as the published `course.json` carries it. */
interface ManifestLesson {
  type?: string;
  explainer?: ManifestVideo | null;
  problem?: ManifestVideo | null;
  solution?: ManifestVideo | null;
}

/** The `course.json` a Publish writes into the Bundle. */
export interface PublishedManifest {
  $schema: string;
  schemaVersion: number;
  courseVersionId: string;
  sections: Array<{ lessons: ManifestLesson[] }>;
}

export const manifestVideos = (manifest: PublishedManifest): ManifestVideo[] =>
  manifest.sections.flatMap((section) =>
    section.lessons.flatMap((lesson) =>
      [lesson.explainer, lesson.problem, lesson.solution].filter(
        (video): video is ManifestVideo => video != null
      )
    )
  );

/** Commit the Draft, so the Commit can be landed. */
export const commitLatestDraft = (
  course: { id: string },
  run: <A, E>(effect: Effect.Effect<A, E, any>) => Promise<A>
) =>
  run(
    Effect.gen(function* () {
      const versionOps = yield* CommitOperationsService;
      const { commit } = yield* onFixtureBranch(
        versionOps.commitDraft({
          courseId: course.id,
          name: "second release",
          description: "",
        })
      );
      return commit.id;
    })
  );

/**
 * Readers over what a fake Dropbox holds and was asked for. Both publish test
 * harnesses install their own fake, so each binds these to its own.
 */
export const bundleReaders = (
  dropbox: () => ReturnType<typeof createFakeDropbox>
) => {
  const remoteBundleVideoPaths = () =>
    Array.from(dropbox().files.values())
      .map((stored) => stored.pathDisplay)
      .filter((remotePath) => remotePath.endsWith(".mp4"))
      .sort();

  return {
    remoteBundleVideoPaths,
    /** The `{versionFingerprint}-{assetFingerprint}` directories the bundle landed in. */
    remoteBundleDirs: () =>
      Array.from(
        new Set(
          remoteBundleVideoPaths().map(
            (remotePath) => remotePath.split("/versions/")[1]!.split("/")[0]!
          )
        )
      ),
    receiptManifest: (): PublishedManifest =>
      JSON.parse(
        dropbox()
          .get(`${DROPBOX_REMOTE_PATH}/test-course/course.json`)!
          .content.toString("utf-8")
      ),
    videoUploadCount: () =>
      dropbox().fetchCalls.filter((call) =>
        isVideoUploadRequest(call.url, call.init)
      ).length,
    copyBatchCount: () =>
      dropbox().fetchCalls.filter((call) =>
        call.url.includes("/2/files/copy_batch_v2")
      ).length,
  };
};

export const {
  remoteBundleVideoPaths,
  remoteBundleDirs,
  receiptManifest,
  videoUploadCount,
  copyBatchCount,
} = bundleReaders(() => fakeDropbox);
