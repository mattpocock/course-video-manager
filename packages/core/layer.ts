import { Layer } from "effect";
import { AgentSessionOperationsService } from "./services/db-agent-session-operations.server.js";
import { ApiTokenOperationsService } from "./services/db-api-token-operations.server.js";
import { AgentOperationsService } from "./services/db-agent-operations.server.js";
import { ClipMockupCommentOperationsService } from "./services/db-clip-mockup-comment-operations.server.js";
import { ClipMockupOperationsService } from "./services/db-clip-mockup-operations.server.js";
import { ClipOperationsService } from "./services/db-clip-operations.server.js";
import { CourseOperationsService } from "./services/db-course-operations.server.js";
import { CourseWriteService } from "./services/course-write-service.js";
import { DeliverableOperationsService } from "./services/db-deliverable-operations.server.js";
import { DiagramComponentOperationsService } from "./services/db-diagram-component-operations.server.js";
import { DiagramOperationsService } from "./services/db-diagram-operations.server.js";
import { DiagramThumbnailStore } from "./services/diagram-thumbnail-store.js";
import { LearningGoalDependencyOperationsService } from "./services/db-learning-goal-dependency-operations.server.js";
import { LearningGoalOperationsService } from "./services/db-learning-goal-operations.server.js";
import { LessonSectionOperationsService } from "./services/db-lesson-section-operations.server.js";
import { OverlayOperationsService } from "./services/db-overlay-operations.server.js";
import { PlanningDiagramOperationsService } from "./services/db-planning-diagram-operations.server.js";
import { PitchOperationsService } from "./services/db-pitch-operations.server.js";
import { PostingQueueOperationsService } from "./services/db-posting-queue-operations.server.js";
import { SearchOperationsService } from "./services/db-search-operations.server.js";
import { CommitOperationsService } from "./services/db-commit-operations.server.js";
import { VideoOperationsService } from "./services/db-video-operations.server.js";
import { UserOperationsService } from "./services/db-user-operations.server.js";
import { LoginOperationsService } from "./services/db-login-operations.server.js";
import { EditLogService } from "./services/edit-log.server.js";
import { CourseMemberOperationsService } from "./services/db-course-member-operations.server.js";

/**
 * Every domain service the RPC surface is allowed to expose, as ONE layer.
 *
 * It is exported from a module rather than built where it is used because
 * Effect memoizes layers by REFERENCE equality: a layer constructed per request
 * would open a fresh connection pool per request. There is exactly one of
 * these, and the deployed app's `ManagedRuntime` is built from it once.
 *
 * Growing this layer is how a verb group is added — see the `apps/remote`
 * router. Note what is NOT here and never will be: the YouTube, Dropbox and
 * AI Hero authentication rows have no service on this list, so no endpoint can
 * be written against them by accident.
 */
export const domainServicesLayer = Layer.mergeAll(
  ApiTokenOperationsService.Default,
  AgentOperationsService.Default,
  UserOperationsService.Default,
  LoginOperationsService.Default,
  SearchOperationsService.Default,
  CourseOperationsService.Default,
  CommitOperationsService.Default,
  LessonSectionOperationsService.Default,
  LearningGoalOperationsService.Default,
  LearningGoalDependencyOperationsService.Default,
  PlanningDiagramOperationsService.Default,
  VideoOperationsService.Default,
  ClipOperationsService.Default,
  ClipMockupOperationsService.Default,
  ClipMockupCommentOperationsService.Default,
  OverlayOperationsService.Default,
  PitchOperationsService.Default,
  DeliverableOperationsService.Default,
  PostingQueueOperationsService.Default,
  // No disk on the deployed box: a Diagram written through the API is stored
  // without a snapshot thumbnail, which is only ever a cache of its scene.
  DiagramOperationsService.Default.pipe(
    Layer.provide(DiagramThumbnailStore.noop)
  ),
  // Read through the API only (`cvm diagram component list`); a Component's
  // thumbnail is written by the playground, never here.
  DiagramComponentOperationsService.Default.pipe(
    Layer.provide(DiagramThumbnailStore.noop)
  ),
  AgentSessionOperationsService.Default,
  CourseWriteService.Default,
  EditLogService.Default,
  CourseMemberOperationsService.Default
);

/** The services `domainServicesLayer` provides. */
export type DomainServices = Layer.Layer.Success<typeof domainServicesLayer>;
