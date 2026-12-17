import { Layer, ManagedRuntime } from "effect";
import { makeStillGate, StillGate } from "./still-gate";
import { existingRecorderClient } from "./recorder-client/existing-client.server";
import {
  DrizzleService,
  type GitWorktreeProbe,
} from "@/services/drizzle-service.server";
import { GitWorktreeProbeLive } from "@cvm/core/git-worktree";
import { NodeContext } from "@effect/platform-node";
import { VideoProcessingService } from "./video-processing-service";
import { BackgroundRemovalService } from "./background-removal-service";
import { VideoEditorLoggerService } from "./video-editor-logger-service";
import { OpenFolderService } from "./open-folder-service";
import { CloudinaryService } from "./cloudinary-service";
import { CloudinaryMarkdownService } from "./cloudinary-markdown-service";
import { CourseWriteService } from "@/services/course-write-service";
import { FFmpegCommandsService } from "./ffmpeg-commands";
import { CoursePublishReadService } from "./course-publish-reads";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { LearningGoalDependencyOperationsService } from "@/services/db-learning-goal-dependency-operations.server";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { DiagramOperationsService } from "@/services/db-diagram-operations.server";
import { DiagramComponentOperationsService } from "@/services/db-diagram-component-operations.server";
import { PitchOperationsService } from "@/services/db-pitch-operations.server";
import { SearchOperationsService } from "@/services/db-search-operations.server";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import { ClipMockupCommentOperationsService } from "@/services/db-clip-mockup-comment-operations.server";
import { OverlayOperationsService } from "@/services/db-overlay-operations.server";
import { ThumbnailOperationsService } from "@/services/db-thumbnail-operations.server";
import { LinkAuthOperationsService } from "@/services/db-link-auth-operations.server";
import { AgentOperationsService } from "@/services/db-agent-operations.server";
import { CourseMemberOperationsService } from "@/services/db-course-member-operations.server";
import { EditLogService } from "@cvm/core/services/edit-log.server";
import { BranchBarService } from "@cvm/core/services/branch-bar.server";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import { BranchesPageService } from "@cvm/core/services/branches-page.server";
import { LoginOperationsService } from "@/services/db-login-operations.server";
import { VideoPostOperationsService } from "@/services/db-video-post-operations.server";
import { PostingQueueOperationsService } from "@/services/db-posting-queue-operations.server";
import { BufferApiService } from "./buffer-api-service.server";
import { ObjectStoreService } from "./object-store-service.server";
import { TextGenerationService } from "./text-generation-service";
import { AutofillService } from "./autofill-service";
import { DiagramThumbnailStoreLive } from "./diagram-thumbnail-store.server";
import { JobOperationsService } from "@cvm/core/services/db-job-operations.server";
import { assertServiceUrlOverrides } from "./service-url-guard";
import { assertStorageRoots } from "./storage-roots";
import { readProfile } from "@/packages/env/profile";

const CloudinaryMarkdownLayer = CloudinaryMarkdownService.Default.pipe(
  Layer.provide(CloudinaryService.Default)
);

/**
 * Every service, on the database client `drizzle` gives. The app server's is
 * `DrizzleService.Default`, which fails on the first try; the Sidecar's Jobs
 * can wait, so theirs is `DrizzleService.Patient` (#2621).
 */
const coreLayerOn = (
  drizzle: Layer.Layer<DrizzleService, never, GitWorktreeProbe>
) =>
  Layer.mergeAll(
    ClipOperationsService.Default,
    CourseOperationsService.Default,
    LearningGoalOperationsService.Default,
    LearningGoalDependencyOperationsService.Default,
    PlanningDiagramOperationsService.Default,
    VideoOperationsService.Default,
    CommitOperationsService.Default,
    LessonSectionOperationsService.Default,
    DiagramOperationsService.Default,
    DiagramComponentOperationsService.Default,
    PitchOperationsService.Default,
    // Global Search's API route; the same search `cvm search` runs.
    SearchOperationsService.Default,
    ClipMockupOperationsService.Default,
    ClipMockupCommentOperationsService.Default,
    OverlayOperationsService.Default,
    ThumbnailOperationsService.Default,
    LinkAuthOperationsService.Default,
    AgentOperationsService.Default,
    CourseMemberOperationsService.Default,
    EditLogService.Default,
    BranchBarService.Default,
    BranchesPageService.Default,
    BranchOperationsService.Default,
    LoginOperationsService.Default,
    // Background Jobs: the app enqueues them; the Sidecar runs them.
    JobOperationsService.Default,
    VideoPostOperationsService.Default,
    PostingQueueOperationsService.Default,
    BufferApiService.Default,
    ObjectStoreService.Default,
    TextGenerationService.Default,
    VideoProcessingService.Default,
    BackgroundRemovalService.Default,
    VideoEditorLoggerService.Default,
    OpenFolderService.Default,
    CloudinaryService.Default,
    CloudinaryMarkdownLayer,
    CourseWriteService.Default,
    FFmpegCommandsService.Default,
    NodeContext.layer
  ).pipe(
    Layer.provideMerge(drizzle.pipe(Layer.provide(GitWorktreeProbeLive))),
    // The Diagram operations store thumbnails through a port `@cvm/core` declares
    // but cannot implement — it has no filesystem. On this machine it is the
    // on-disk store.
    Layer.provide(DiagramThumbnailStoreLive)
  );

// The read side of Publish — export addresses and the publish gate. The
// export and the Publish themselves, the vertical render and the Overlay
// renderer are the Sidecar's alone (`sidecar/sidecar-layer.ts`): nothing in
// this layer spawns an encode, so no route can reach one.
const publishReadLayerOn = (coreLayer: ReturnType<typeof coreLayerOn>) =>
  CoursePublishReadService.Default.pipe(Layer.provide(coreLayer));

// The Autofill is a job of its own, not a stage of a Publish (ADR 0024, mattpocock/personal-wiki#1002), so
// it sits beside the publish layer rather than inside it.
const autofillLayerOn = (coreLayer: ReturnType<typeof coreLayerOn>) =>
  AutofillService.DefaultWithoutDependencies.pipe(Layer.provide(coreLayer));

readProfile();
// Before any service is built: a base-URL override in .env that names a host
// other than the service's own (or loopback) would send it the real token.
assertServiceUrlOverrides(process.env);
// And before any file is read: without STORAGE_ROOTS no Footage, export or
// Clip Mockup can be found, so the server refuses to start, naming it.
assertStorageRoots(process.env);

// A still's decode waits for the recorder to stop (`still-gate.ts`). Until
// the recorder client is made nothing can be recording, so it reads as idle;
// so does a client made by code from before the gate (it outlives a
// dev-server reload) until `pnpm dev` is restarted.
const stillGateLayer = Layer.sync(StillGate, () => ({
  run: makeStillGate({
    recording: () => existingRecorderClient()?.recording?.() ?? false,
    onRecordingChange: (listener) =>
      existingRecorderClient()?.onRecordingChange?.(listener) ?? (() => {}),
  }),
}));

/**
 * `layerLive` on another database client: the Sidecar's patient one.
 *
 * It has no **Acting User**: the app's is each request's own, the Person
 * signed in on that device (`makeLoader`/`makeAction`, from the sign-in
 * gate), and the Sidecar's is its own (`sidecar-layer.ts`).
 */
export const layerLiveOn = (
  drizzle: Layer.Layer<DrizzleService, never, GitWorktreeProbe>
) => {
  const coreLayer = coreLayerOn(drizzle);
  return Layer.mergeAll(
    coreLayer,
    publishReadLayerOn(coreLayer),
    autofillLayerOn(coreLayer),
    stillGateLayer
  );
};

export const layerLive = layerLiveOn(DrizzleService.Default);

/**
 * Every service `runtimeLive` can hand out.
 *
 * `makeLoader`/`makeAction` constrain a route's requirements to THIS, so a
 * route that asks for a service missing from `layerLive` fails to compile
 * rather than 500-ing on the first request (#1737).
 */
export type LayerLive = Layer.Layer.Success<typeof layerLive>;

export const runtimeLive = ManagedRuntime.make(layerLive);
