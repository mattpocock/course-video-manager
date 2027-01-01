import { createApp } from "@cvm/remote/app";
import { fromPartial } from "@total-typescript/shoehorn";
import { Effect, Layer } from "effect";
import { beforeAll, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { RemoteRuntime } from "@cvm/remote/runtime";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { generateApiToken } from "@cvm/core/lib/api-token.server";
import { nowMs, toDate } from "@/packages/clock";
import { buildRemoteLayer } from "./cli-remote-test-harness";
import type { RemoteServices } from "./rpc-layer";
import { CliBranch } from "./branch-flag";
import { FIXTURE_BRANCH } from "./cli-fixture-branch";
import {
  buildWorld,
  PERSON,
  WRITES as ROW_WRITES,
} from "./cli-edit-log-coverage-test-harness";
import { BRANCH_WRITES } from "./cli-edit-log-coverage-branch-writes";
import { CHANGE_REQUEST_WRITES } from "./cli-edit-log-coverage-change-request-writes";

const WRITES = { ...ROW_WRITES, ...BRANCH_WRITES, ...CHANGE_REQUEST_WRITES };

const NOT_RECORDED: Record<string, string> = {
  "/rpc/agent/createAgent": "identity: Users are not Course material",
  "/rpc/agent/createKey": "identity: an Agent Key is a credential",
  "/rpc/agent/revokeKey": "identity: an Agent Key is a credential",
  "/rpc/login/approveRequest": "identity: a Login is a credential",
  "/rpc/login/revokeLogin": "identity: a Login is a credential",
  "/rpc/login/logout": "identity: a Login is a credential",
  "/rpc/user/createPerson": "identity: Users are not Course material",
  "/rpc/user/createLoginLink": "identity: a Login Link is a credential",
  "/rpc/user/deactivateUser": "identity: Users are not Course material",
  "/rpc/user/reactivateUser": "identity: Users are not Course material",
  "/rpc/user/setAdmin": "identity: Users are not Course material",
};

const READS = new Set(
  [
    "user/whoami user/listUsers login/listLogins agent/listAgents agent/listKeys",
    "edit-log/listEdits search/search",
    "course/getCourses course/getArchivedCourses course/getVersionGraph",
    "course/getCourseById course/getCourseWithSlimClipsById",
    "course/getPlanningDiagram course/listDiagramLayout course/getLayoutRow",
    "course/getFootageByRole course/getActiveTimeByActivity",
    "course/getVideoTranscripts course-member/listMembers",
    "commit/getDraftAndCommits commit/getDraftOrCommitById",
    "commit/getVersionWithSections commit/resolveEntityRef commit/getCommits",
    "commit/getCommitById commit/getCommitWithSections commit/getDraft",
    "commit/findDraftSuccessor commit/getTree commit/resolveCommitRef",
    "section/getSectionsByDraftOrCommitId section/getSectionWithHierarchyById",
    "learning-goal/listLearningGoalsByVersionId",
    "learning-goal/listLearningGoalsBySectionId",
    "learning-goal/getLearningGoalById learning-goal/listDependencies",
    "lesson/getLessonsBySectionId lesson/getLessonById",
    "lesson/getLessonWithHierarchyById lesson/getArchivedLessonsBySectionId",
    "video/getAllStandaloneVideos video/getArchivedStandaloneVideos",
    "video/getVideoRowById video/getVideoWithClipsById video/getVideoDeepById",
    "video/getCommitThumbnailPathsByLineageId video/getRecordingSessionForCut",
    "agent-session/getVideoAgentSessions",
    "clip/getClipsByIds clip/listTimelineOrder clip/listTranscriptWords",
    "clip/listClipLayers",
    "clip-mockup/listClipMockupsByVideoId clip-mockup/readAnimatic",
    "clip-mockup/listAnimaticOrder clip-mockup/getClipMockupById",
    "clip-mockup/getClipMockupsByIds",
    "clip-mockup/countActiveClipMockupsByVideoIds",
    "clip-mockup-comment/listClipMockupCommentsByVideoId",
    "clip-mockup-comment/getClipMockupCommentById",
    "chapter/getChaptersByIds chapter/listChaptersByVideoId",
    "chapter/listVideoChapterPlans",
    "overlay/listOverlaysByVideoId overlay/getOverlaysByIds",
    "overlay/getRecordingSessionChatHighlights overlay/getChatHighlightById",
    "pitch/listPitches pitch/getPitch pitch/getPitchWithVideos",
    "short/listPostingQueue",
    "diagram/getDiagram diagram/getDiagramSnapshot diagram/listDiagramSummaries",
    "diagram/searchDiagrams diagram/listSnapshotsWithClips",
    "diagram-component/listComponentFragments",
    "branch/listBranches branch/getBranch",
    "branch/getBranchStatus branch/getBranchDiff branch/listConflicts",
    "branch/listChangeRequests branch/getChangeRequest branch/diffChangeRequest",
  ]
    .flatMap((line) => line.split(" "))
    .map((path) => `/rpc/${path}`)
);

const rpcRoutes = () =>
  createApp(fromPartial<RemoteRuntime>({}))
    .routes.filter(
      (route) => route.path.startsWith("/rpc/") && route.method === "POST"
    )
    .map((route) => route.path);

let testDb: TestDb;
let layer: Layer.Layer<RemoteServices>;
const hits: string[] = [];

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
});

const actAsMatt = async () => {
  const token = generateApiToken();
  await testDb.insert(schema.apiTokens).values({
    id: token.id,
    tokenHash: token.tokenHash,
    name: "coverage",
    ownerId: "user_matt",
    expiresAt: toDate(nowMs() + 60 * 60 * 1000),
  });
  layer = buildRemoteLayer(testDb, {
    token: token.secret,
    beforeRequest: async (url) => {
      hits.push(new URL(url).pathname);
    },
  });
};

const editCount = async () => (await testDb.select().from(schema.edits)).length;

const run = <A, E>(effect: Effect.Effect<A, E, RemoteServices>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.locally(CliBranch, { name: FIXTURE_BRANCH, echoes: [] }),
      Effect.provide(layer)
    )
  );

describe("Edit Log coverage", () => {
  it("names every RPC route exactly once as a write, an unrecorded write, or a read", () => {
    const routes = rpcRoutes();
    const named = [
      ...Object.keys(WRITES),
      ...Object.keys(NOT_RECORDED),
      ...READS,
    ];
    expect(new Set(named).size).toBe(named.length);
    expect([...named].sort()).toEqual([...routes].sort());
  });

  it.each(Object.entries(WRITES))(
    "%s appends an Edit",
    async (route, write) => {
      await truncateAllTables(testDb);
      await testDb.insert(schema.users).values(PERSON).onConflictDoNothing();
      await actAsMatt();
      const world = await run(buildWorld(testDb));
      if (write.setup) await run(write.setup(world));
      const before = await editCount();
      hits.length = 0;
      await run(write.write(world));
      expect(hits).toContain(route);
      expect(await editCount()).toBeGreaterThan(before);
    }
  );
});
