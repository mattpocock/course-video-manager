import { Context, Layer } from "effect";
import { AgentSessionOperationsService } from "@/services/db-agent-session-operations.server";
import { ClipMockupCommentOperationsService } from "@/services/db-clip-mockup-comment-operations.server";
import { ClipMockupOperationsService } from "@/services/db-clip-mockup-operations.server";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { CourseWriteService } from "@/services/course-write-service";
import { DeliverableOperationsService } from "@/services/db-deliverable-operations.server";
import { DiagramOperationsService } from "@/services/db-diagram-operations.server";
import { DiagramComponentOperationsService } from "@/services/db-diagram-component-operations.server";
import { diagramComponentService, diagramService } from "./rpc-layer.diagram";
import { clipService } from "./rpc-layer.clip";
import { planningDiagramService } from "./rpc-layer.planning-diagram";
import { pitchService } from "./rpc-layer.pitch";
import { postingQueueService } from "./rpc-layer.short";
import { videoService } from "./rpc-layer.video";
import { LoginClient, loginClientLayer, loginService } from "./rpc-layer.login";
import { LoginOperationsService } from "@/services/db-login-operations.server";
import { LearningGoalDependencyOperationsService } from "@/services/db-learning-goal-dependency-operations.server";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { OverlayOperationsService } from "@/services/db-overlay-operations.server";
import { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import { PitchOperationsService } from "@/services/db-pitch-operations.server";
import { PostingQueueOperationsService } from "@/services/db-posting-queue-operations.server";
import { SearchOperationsService } from "@/services/db-search-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { UserOperationsService } from "@/services/db-user-operations.server";
import { EditLogService } from "@cvm/core/services/edit-log.server";
import { CourseMemberOperationsService } from "@cvm/core/services/db-course-member-operations.server";
import { ActingUser } from "@cvm/core/services/acting-user";
import { CurrentLogin } from "@cvm/core/services/current-login";
import {
  callRpc,
  makeRpcClient,
  rpcMethod,
  type RemoteService,
  type RpcClient,
  type RpcClientConfig,
} from "./rpc-client";

/**
 * The CLI's transport layer: the domain services, backed by HTTP instead of a
 * Postgres connection.
 *
 * The services keep their existing TAGS and their existing SIGNATURES, so no
 * command handler knows or cares that the work now happens on another machine —
 * swapping the layer is the whole change, and every `cli-*` test asserts on
 * exactly what it asserted on before.
 *
 * THERE IS ONE TRANSPORT. The author's own `cvm` goes through here too. A
 * second in-process path for local use would be the path least exercised, on
 * the machine least watched.
 *
 * HOW A METHOD IS ADDED, and what stops it going wrong. One `.post` in the
 * matching `apps/remote/routes/*` file, one line here — and three separate
 * things check that line:
 *
 *   the ENDPOINT   `hc<RemoteApp>` is built from the deployed app's route
 *                  table, so a renamed or missing route is a compile error
 *                  rather than a 404 on a box nobody is watching;
 *   the SIGNATURE  `satisfies RemoteService<T>` checks each method against the
 *                  service's own declaration in `@cvm/core`;
 *   the ARGUMENTS  `rpcMethod` forwards them variadically, so there is nowhere
 *                  for a hand-written call to reorder or drop one.
 *
 * THE ONE CAST, and it is literally one — see `remoteLayer` at the bottom of
 * this file. An RPC-backed service reaches `Layer.succeed` through a cast,
 * because over HTTP every method's failure channel also carries
 * AuthenticationError and TransportError, and Effect's error channel does not
 * widen on assignment. The CLI renderer dispatches on `_tag` and handles an
 * unknown tag defensively, so the mismatch is contained to that one line
 * rather than rippling through every command signature. That is the price of
 * the services keeping their tags across the move to HTTP, and it is worth
 * paying: no command handler changed.
 */

const courseService = (client: RpcClient) =>
  ({
    _tag: "CourseOperationsService",
    getCourses: rpcMethod((json) =>
      client.rpc.course.getCourses.$post({ json })
    ),
    getArchivedCourses: rpcMethod((json) =>
      client.rpc.course.getArchivedCourses.$post({ json })
    ),
    getCourseById: rpcMethod((json) =>
      client.rpc.course.getCourseById.$post({ json })
    ),
    getCourseWithSlimClipsById: rpcMethod((json) =>
      client.rpc.course.getCourseWithSlimClipsById.$post({ json })
    ),
    getVideoTranscripts: rpcMethod((json) =>
      client.rpc.course.getVideoTranscripts.$post({ json })
    ),
    updateCourseRole: rpcMethod((json) =>
      client.rpc.course.updateCourseRole.$post({ json })
    ),
    getFootageByRole: rpcMethod((json) =>
      client.rpc.course.getFootageByRole.$post({ json })
    ),
    getActiveTimeByActivity: rpcMethod((json) =>
      client.rpc.course.getActiveTimeByActivity.$post({ json })
    ),
  }) satisfies RemoteService<CourseOperationsService>;

const commitService = (client: RpcClient) =>
  ({
    _tag: "CommitOperationsService",
    getDraftAndCommits: rpcMethod((json) =>
      client.rpc.commit.getDraftAndCommits.$post({ json })
    ),
    getDraftOrCommitById: rpcMethod((json) =>
      client.rpc.commit.getDraftOrCommitById.$post({ json })
    ),
    getVersionWithSections: rpcMethod((json) =>
      client.rpc.commit.getVersionWithSections.$post({ json })
    ),
    resolveEntityRef: rpcMethod((json) =>
      client.rpc.commit.resolveEntityRef.$post({ json })
    ),
    getCommits: rpcMethod((json) =>
      client.rpc.commit.getCommits.$post({ json })
    ),
    getCommitById: rpcMethod((json) =>
      client.rpc.commit.getCommitById.$post({ json })
    ),
    getCommitWithSections: rpcMethod((json) =>
      client.rpc.commit.getCommitWithSections.$post({ json })
    ),
    getDraft: rpcMethod((json) => client.rpc.commit.getDraft.$post({ json })),
    commitDraft: rpcMethod((json) =>
      client.rpc.commit.commitDraft.$post({ json })
    ),
    revertHeadCommit: rpcMethod((json) =>
      client.rpc.commit.revertHeadCommit.$post({ json })
    ),
    findDraftSuccessor: rpcMethod((json) =>
      client.rpc.commit.findDraftSuccessor.$post({ json })
    ),
  }) satisfies RemoteService<CommitOperationsService>;

/**
 * Sections and Lessons are two nouns to an agent but one service here, so this
 * object spans the `/rpc/section` and `/rpc/lesson` groups.
 */
const lessonSectionService = (client: RpcClient) =>
  ({
    _tag: "LessonSectionOperationsService",
    getSectionsByDraftOrCommitId: rpcMethod((json) =>
      client.rpc.section.getSectionsByDraftOrCommitId.$post({ json })
    ),
    getSectionWithHierarchyById: rpcMethod((json) =>
      client.rpc.section.getSectionWithHierarchyById.$post({ json })
    ),
    createSections: rpcMethod((json) =>
      client.rpc.section.createSections.$post({ json })
    ),
    updateSectionTitle: rpcMethod((json) =>
      client.rpc.section.updateSectionTitle.$post({ json })
    ),
    archiveSection: rpcMethod((json) =>
      client.rpc.section.archiveSection.$post({ json })
    ),
    batchUpdateSectionOrders: rpcMethod((json) =>
      client.rpc.section.batchUpdateSectionOrders.$post({ json })
    ),
    getLessonsBySectionId: rpcMethod((json) =>
      client.rpc.lesson.getLessonsBySectionId.$post({ json })
    ),
    getLessonById: rpcMethod((json) =>
      client.rpc.lesson.getLessonById.$post({ json })
    ),
    getLessonWithHierarchyById: rpcMethod((json) =>
      client.rpc.lesson.getLessonWithHierarchyById.$post({ json })
    ),
    createLesson: rpcMethod((json) =>
      client.rpc.lesson.createLesson.$post({ json })
    ),
    updateLesson: rpcMethod((json) =>
      client.rpc.lesson.updateLesson.$post({ json })
    ),
    batchUpdateLessonOrders: rpcMethod((json) =>
      client.rpc.lesson.batchUpdateLessonOrders.$post({ json })
    ),
    deleteLesson: rpcMethod((json) =>
      client.rpc.lesson.deleteLesson.$post({ json })
    ),
    getArchivedLessonsBySectionId: rpcMethod((json) =>
      client.rpc.lesson.getArchivedLessonsBySectionId.$post({ json })
    ),
    unarchiveLesson: rpcMethod((json) =>
      client.rpc.lesson.unarchiveLesson.$post({ json })
    ),
  }) satisfies RemoteService<LessonSectionOperationsService>;

/**
 * `cvm lesson move` across Sections — the one CourseWriteService write the CLI
 * needs. A within-Section move and `cvm section move` use the
 * `batchUpdate…Orders` primitives above.
 */
const courseWriteService = (client: RpcClient) =>
  ({
    _tag: "CourseWriteService",
    moveToSection: rpcMethod((json) =>
      client.rpc.lesson.moveToSection.$post({ json })
    ),
  }) satisfies RemoteService<CourseWriteService>;

const overlayService = (client: RpcClient) =>
  ({
    _tag: "OverlayOperationsService",
    listOverlaysByVideoId: rpcMethod((json) =>
      client.rpc.overlay.listOverlaysByVideoId.$post({ json })
    ),
    getOverlaysByIds: rpcMethod((json) =>
      client.rpc.overlay.getOverlaysByIds.$post({ json })
    ),
    getRecordingSessionChatHighlights: rpcMethod((json) =>
      client.rpc.overlay.getRecordingSessionChatHighlights.$post({ json })
    ),
    getChatHighlightById: rpcMethod((json) =>
      client.rpc.overlay.getChatHighlightById.$post({ json })
    ),
    createOverlay: rpcMethod((json) =>
      client.rpc.overlay.createOverlay.$post({ json })
    ),
    updateOverlay: rpcMethod((json) =>
      client.rpc.overlay.updateOverlay.$post({ json })
    ),
    deleteOverlay: rpcMethod((json) =>
      client.rpc.overlay.deleteOverlay.$post({ json })
    ),
  }) satisfies RemoteService<OverlayOperationsService>;

const clipMockupService = (client: RpcClient) =>
  ({
    _tag: "ClipMockupOperationsService",
    listClipMockupsByVideoId: rpcMethod((json) =>
      client.rpc["clip-mockup"].listClipMockupsByVideoId.$post({ json })
    ),
    readAnimatic: rpcMethod((json) =>
      client.rpc["clip-mockup"].readAnimatic.$post({ json })
    ),
    listAnimaticOrder: rpcMethod((json) =>
      client.rpc["clip-mockup"].listAnimaticOrder.$post({ json })
    ),
    getClipMockupById: rpcMethod((json) =>
      client.rpc["clip-mockup"].getClipMockupById.$post({ json })
    ),
    getClipMockupsByIds: rpcMethod((json) =>
      client.rpc["clip-mockup"].getClipMockupsByIds.$post({ json })
    ),
    createClipMockups: rpcMethod((json) =>
      client.rpc["clip-mockup"].createClipMockups.$post({ json })
    ),
    updateClipMockups: rpcMethod((json) =>
      client.rpc["clip-mockup"].updateClipMockups.$post({ json })
    ),
    moveClipMockup: rpcMethod((json) =>
      client.rpc["clip-mockup"].moveClipMockup.$post({ json })
    ),
    archiveClipMockups: rpcMethod((json) =>
      client.rpc["clip-mockup"].archiveClipMockups.$post({ json })
    ),
    countActiveClipMockupsByVideoIds: rpcMethod((json) =>
      client.rpc["clip-mockup"].countActiveClipMockupsByVideoIds.$post({ json })
    ),
    clearAnimatic: rpcMethod((json) =>
      client.rpc["clip-mockup"].clearAnimatic.$post({ json })
    ),
  }) satisfies RemoteService<ClipMockupOperationsService>;

const agentSessionService = (client: RpcClient) =>
  ({
    _tag: "AgentSessionOperationsService",
    setVideoAgentSessions: rpcMethod((json) =>
      client.rpc["agent-session"].setVideoAgentSessions.$post({ json })
    ),
    getVideoAgentSessions: rpcMethod((json) =>
      client.rpc["agent-session"].getVideoAgentSessions.$post({ json })
    ),
    clearVideoAgentSessions: rpcMethod((json) =>
      client.rpc["agent-session"].clearVideoAgentSessions.$post({ json })
    ),
  }) satisfies RemoteService<AgentSessionOperationsService>;

const clipMockupCommentService = (client: RpcClient) =>
  ({
    _tag: "ClipMockupCommentOperationsService",
    listClipMockupCommentsByVideoId: rpcMethod((json) =>
      client.rpc["clip-mockup-comment"].listClipMockupCommentsByVideoId.$post({
        json,
      })
    ),
    getClipMockupCommentById: rpcMethod((json) =>
      client.rpc["clip-mockup-comment"].getClipMockupCommentById.$post({ json })
    ),
    createClipMockupComment: rpcMethod((json) =>
      client.rpc["clip-mockup-comment"].createClipMockupComment.$post({ json })
    ),
    updateClipMockupComment: rpcMethod((json) =>
      client.rpc["clip-mockup-comment"].updateClipMockupComment.$post({ json })
    ),
    deleteClipMockupComment: rpcMethod((json) =>
      client.rpc["clip-mockup-comment"].deleteClipMockupComment.$post({ json })
    ),
  }) satisfies RemoteService<ClipMockupCommentOperationsService>;

const learningGoalService = (client: RpcClient) =>
  ({
    _tag: "LearningGoalOperationsService",
    listLearningGoalsByVersionId: rpcMethod((json) =>
      client.rpc["learning-goal"].listLearningGoalsByVersionId.$post({ json })
    ),
    listLearningGoalsBySectionId: rpcMethod((json) =>
      client.rpc["learning-goal"].listLearningGoalsBySectionId.$post({ json })
    ),
    getLearningGoalById: rpcMethod((json) =>
      client.rpc["learning-goal"].getLearningGoalById.$post({ json })
    ),
    createLearningGoal: rpcMethod((json) =>
      client.rpc["learning-goal"].createLearningGoal.$post({ json })
    ),
    updateLearningGoal: rpcMethod((json) =>
      client.rpc["learning-goal"].updateLearningGoal.$post({ json })
    ),
    setLearningGoalLesson: rpcMethod((json) =>
      client.rpc["learning-goal"].setLearningGoalLesson.$post({ json })
    ),
    moveLearningGoal: rpcMethod((json) =>
      client.rpc["learning-goal"].moveLearningGoal.$post({ json })
    ),
    deleteLearningGoal: rpcMethod((json) =>
      client.rpc["learning-goal"].deleteLearningGoal.$post({ json })
    ),
  }) satisfies RemoteService<LearningGoalOperationsService>;

const learningGoalDependencyService = (client: RpcClient) =>
  ({
    _tag: "LearningGoalDependencyOperationsService",
    listDependencies: rpcMethod((json) =>
      client.rpc["learning-goal"].listDependencies.$post({ json })
    ),
    addDependency: rpcMethod((json) =>
      client.rpc["learning-goal"].addDependency.$post({ json })
    ),
    removeDependency: rpcMethod((json) =>
      client.rpc["learning-goal"].removeDependency.$post({ json })
    ),
    getVersionGraph: rpcMethod((json) =>
      client.rpc.course.getVersionGraph.$post({ json })
    ),
  }) satisfies RemoteService<LearningGoalDependencyOperationsService>;

const deliverableService = (client: RpcClient) =>
  ({
    _tag: "DeliverableOperationsService",
    listDeliverables: rpcMethod((json) =>
      client.rpc.deliverable.listDeliverables.$post({ json })
    ),
    getDeliverableById: rpcMethod((json) =>
      client.rpc.deliverable.getDeliverableById.$post({ json })
    ),
    createDeliverable: rpcMethod((json) =>
      client.rpc.deliverable.createDeliverable.$post({ json })
    ),
    updateDeliverable: rpcMethod((json) =>
      client.rpc.deliverable.updateDeliverable.$post({ json })
    ),
    archiveDeliverable: rpcMethod((json) =>
      client.rpc.deliverable.archiveDeliverable.$post({ json })
    ),
  }) satisfies RemoteService<DeliverableOperationsService>;

const searchService = (client: RpcClient) =>
  ({
    _tag: "SearchOperationsService",
    // The one method that cannot use `rpcMethod`: `types` is a Set in the
    // service and a Set is not JSON, so this call site converts it and the
    // matching route in apps/remote/routes/search.ts converts it back.
    search: (params) =>
      callRpc((json) => client.rpc.search.search.$post({ json }), {
        root: params.root,
        query: params.query,
        types: [...params.types],
      }),
  }) satisfies RemoteService<SearchOperationsService>;

const userService = (client: RpcClient) =>
  ({
    _tag: "UserOperationsService",
    whoami: rpcMethod((json) => client.rpc.user.whoami.$post({ json })),
    createPerson: rpcMethod((json) =>
      client.rpc.user.createPerson.$post({ json })
    ),
    createLoginLink: rpcMethod((json) =>
      client.rpc.user.createLoginLink.$post({ json })
    ),
    listUsers: rpcMethod((json) => client.rpc.user.listUsers.$post({ json })),
    deactivateUser: rpcMethod((json) =>
      client.rpc.user.deactivateUser.$post({ json })
    ),
    reactivateUser: rpcMethod((json) =>
      client.rpc.user.reactivateUser.$post({ json })
    ),
    setAdmin: rpcMethod((json) => client.rpc.user.setAdmin.$post({ json })),
  }) satisfies RemoteService<UserOperationsService>;

const editLogService = (client: RpcClient) =>
  ({
    _tag: "EditLogService",
    listEdits: rpcMethod((json) =>
      client.rpc["edit-log"].listEdits.$post({ json })
    ),
  }) satisfies RemoteService<EditLogService>;

const courseMemberService = (client: RpcClient) =>
  ({
    _tag: "CourseMemberOperationsService",
    addMember: rpcMethod((json) =>
      client.rpc["course-member"].addMember.$post({ json })
    ),
    setMemberRights: rpcMethod((json) =>
      client.rpc["course-member"].setMemberRights.$post({ json })
    ),
    removeMember: rpcMethod((json) =>
      client.rpc["course-member"].removeMember.$post({ json })
    ),
    listMembers: rpcMethod((json) =>
      client.rpc["course-member"].listMembers.$post({ json })
    ),
  }) satisfies RemoteService<CourseMemberOperationsService>;

/**
 * Every domain service the `cvm` CLI reaches over HTTP, and the Acting User,
 * which the server resolves from the request's token
 * (`ActingUser.resolvedByServer`).
 */
export type RemoteServices =
  | ActingUser
  | CurrentLogin
  | UserOperationsService
  | LoginOperationsService
  | LoginClient
  | EditLogService
  | CourseMemberOperationsService
  | SearchOperationsService
  | CourseOperationsService
  | CommitOperationsService
  | LessonSectionOperationsService
  | LearningGoalOperationsService
  | LearningGoalDependencyOperationsService
  | VideoOperationsService
  | ClipOperationsService
  | OverlayOperationsService
  | ClipMockupOperationsService
  | ClipMockupCommentOperationsService
  | AgentSessionOperationsService
  | PlanningDiagramOperationsService
  | PitchOperationsService
  | DeliverableOperationsService
  | PostingQueueOperationsService
  | DiagramOperationsService
  | DiagramComponentOperationsService
  | CourseWriteService;

/**
 * One RPC-backed service, as the layer that hands it out under the tag the
 * command handlers already ask for.
 *
 * This is where the cast the doc block above describes lives, and it is the
 * only one in the file: `satisfies RemoteService<T>` on each service object has
 * already checked every method against the service's own declaration, so all
 * that is left here is widening a failure channel Effect will not widen by
 * itself. Written once, it cannot drift between the ten call sites — and a
 * service object handed to the wrong tag is still a compile error, because
 * `build` is typed by the tag it is given.
 */
const remoteLayer = <I, S>(
  tag: Context.Tag<I, S>,
  build: (client: RpcClient) => RemoteService<S>,
  client: RpcClient
): Layer.Layer<I> => Layer.succeed(tag, build(client) as S);

export const makeRemoteLayer = (
  config: RpcClientConfig
): Layer.Layer<RemoteServices> => {
  const client = makeRpcClient(config);

  return Layer.mergeAll(
    ActingUser.resolvedByServer,
    CurrentLogin.resolvedByServer,
    remoteLayer(UserOperationsService, userService, client),
    remoteLayer(LoginOperationsService, loginService, client),
    loginClientLayer(config, client),
    remoteLayer(EditLogService, editLogService, client),
    remoteLayer(CourseMemberOperationsService, courseMemberService, client),
    remoteLayer(SearchOperationsService, searchService, client),
    remoteLayer(CourseOperationsService, courseService, client),
    remoteLayer(CommitOperationsService, commitService, client),
    remoteLayer(LessonSectionOperationsService, lessonSectionService, client),
    remoteLayer(LearningGoalOperationsService, learningGoalService, client),
    remoteLayer(
      LearningGoalDependencyOperationsService,
      learningGoalDependencyService,
      client
    ),
    remoteLayer(VideoOperationsService, videoService, client),
    remoteLayer(ClipOperationsService, clipService, client),
    remoteLayer(OverlayOperationsService, overlayService, client),
    remoteLayer(ClipMockupOperationsService, clipMockupService, client),
    remoteLayer(
      ClipMockupCommentOperationsService,
      clipMockupCommentService,
      client
    ),
    remoteLayer(AgentSessionOperationsService, agentSessionService, client),
    remoteLayer(
      PlanningDiagramOperationsService,
      planningDiagramService,
      client
    ),
    remoteLayer(PitchOperationsService, pitchService, client),
    remoteLayer(DeliverableOperationsService, deliverableService, client),
    remoteLayer(PostingQueueOperationsService, postingQueueService, client),
    remoteLayer(DiagramOperationsService, diagramService, client),
    remoteLayer(
      DiagramComponentOperationsService,
      diagramComponentService,
      client
    ),
    remoteLayer(CourseWriteService, courseWriteService, client)
  );
};
