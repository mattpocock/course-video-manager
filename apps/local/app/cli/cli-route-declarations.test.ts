import { createApp } from "@cvm/remote/app";
import { declaredActionOf } from "@cvm/remote/rpc";
import { ACTIONS } from "@cvm/core/features/users/actions";
import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, it } from "vitest";
import type { RemoteRuntime } from "@cvm/remote/runtime";

const rpcRoutes = () =>
  createApp(fromPartial<RemoteRuntime>({})).routes.filter(
    (route) => route.path.startsWith("/rpc/") && route.method === "POST"
  );

describe("remote route declarations", () => {
  it("finds the RPC routes", () => {
    expect(rpcRoutes().length).toBeGreaterThan(100);
  });

  it("every RPC route declares an Action from the catalogue", () => {
    const undeclared = rpcRoutes()
      .filter((route) => {
        const action = declaredActionOf(route.handler);
        return !ACTIONS.some((known) => known === action);
      })
      .map((route) => route.path);
    expect(undeclared).toEqual([]);
  });

  it("opens only the routes a Member's reads and writes need, and keeps the rest Admin-only", () => {
    const byAction = new Map<string, string[]>();
    for (const route of rpcRoutes()) {
      const action = declaredActionOf(route.handler) ?? "undeclared";
      byAction.set(action, [...(byAction.get(action) ?? []), route.path]);
    }
    expect(byAction.get("self")).toEqual([
      "/rpc/user/whoami",
      "/rpc/login/listLogins",
      "/rpc/login/revokeLogin",
      "/rpc/login/logout",
      "/rpc/agent/listAgents",
      "/rpc/agent/listKeys",
      "/rpc/agent/revokeKey",
    ]);
    expect(byAction.get("agent.create")).toEqual(["/rpc/agent/createAgent"]);
    expect(byAction.get("agent-key.create")).toEqual(["/rpc/agent/createKey"]);
    expect(byAction.get("users.manage")).toEqual([
      "/rpc/user/createPerson",
      "/rpc/user/deactivateUser",
      "/rpc/user/reactivateUser",
      "/rpc/user/setAdmin",
    ]);
    expect(byAction.get("login-link.create")).toEqual([
      "/rpc/user/createLoginLink",
    ]);
    expect(byAction.get("login.approve")).toEqual([
      "/rpc/login/approveRequest",
    ]);
    expect(byAction.get("commit.create")).toEqual(["/rpc/commit/commitDraft"]);
    expect(byAction.get("revert")).toEqual(["/rpc/commit/revertCommit"]);
    expect(byAction.get("members.manage")).toEqual([
      "/rpc/course-member/addMember",
      "/rpc/course-member/setMemberRights",
      "/rpc/course-member/removeMember",
      "/rpc/course-member/listMembers",
    ]);
    expect(byAction.get("admin")).toContain("/rpc/edit-log/listEdits");
    expect(byAction.get("course.read")).toEqual([
      "/rpc/search/search",
      "/rpc/course/getCourses",
      "/rpc/course/getArchivedCourses",
      "/rpc/course/getVersionGraph",
      "/rpc/course/getCourseById",
      "/rpc/course/getCourseWithSlimClipsById",
      "/rpc/course/getVideoTranscripts",
      "/rpc/commit/getDraftOrCommitById",
      "/rpc/commit/getVersionWithSections",
      "/rpc/commit/resolveCommitRef",
      "/rpc/commit/resolveEntityRef",
      "/rpc/commit/getCommits",
      "/rpc/commit/getCommitWithSections",
      "/rpc/commit/getDraft",
      "/rpc/commit/getTree",
      "/rpc/branch/listBranches",
      "/rpc/branch/getBranch",
      "/rpc/branch/getBranchStatus",
      "/rpc/branch/getBranchDiff",
      "/rpc/branch/listConflicts",
      "/rpc/branch/listChangeRequests",
      "/rpc/branch/getChangeRequest",
      "/rpc/branch/diffChangeRequest",
      "/rpc/section/getSectionsByDraftOrCommitId",
      "/rpc/section/getSectionWithHierarchyById",
      "/rpc/learning-goal/listLearningGoalsByVersionId",
      "/rpc/learning-goal/listLearningGoalsBySectionId",
      "/rpc/learning-goal/getLearningGoalById",
      "/rpc/learning-goal/listDependencies",
      "/rpc/lesson/getLessonsBySectionId",
      "/rpc/lesson/getLessonById",
      "/rpc/lesson/getLessonWithHierarchyById",
      "/rpc/lesson/getArchivedLessonsBySectionId",
      "/rpc/video/getVideoRowById",
      "/rpc/video/getVideoWithClipsById",
      "/rpc/clip/getClipsByIds",
      "/rpc/clip/listTimelineOrder",
      "/rpc/clip/listTranscriptWords",
      "/rpc/clip/listClipLayers",
      "/rpc/clip-mockup/listClipMockupsByVideoId",
      "/rpc/clip-mockup/readAnimatic",
      "/rpc/clip-mockup/listAnimaticOrder",
      "/rpc/clip-mockup/getClipMockupById",
      "/rpc/clip-mockup/getClipMockupsByIds",
      "/rpc/clip-mockup/countActiveClipMockupsByVideoIds",
      "/rpc/chapter/getChaptersByIds",
      "/rpc/chapter/listChaptersByVideoId",
      "/rpc/chapter/listVideoChapterPlans",
    ]);
    expect(byAction.get("admin")).toContain("/rpc/course/getPlanningDiagram");
    expect(byAction.get("admin")).toContain("/rpc/user/listUsers");
    expect(byAction.get("admin")).toContain("/rpc/video/createStandaloneVideo");
    expect(byAction.get("draft.edit")).toContain(
      "/rpc/video/updateVideoFields"
    );
  });

  it("leaves only the Login Request and Login Link routes public, outside /rpc", () => {
    const publicRoutes = createApp(fromPartial<RemoteRuntime>({}))
      .routes.filter((route) => declaredActionOf(route.handler) === "public")
      .map((route) => route.path);
    expect(publicRoutes).toEqual([
      "/login-request/start",
      "/login-request/collect",
      "/login-link/redeem",
    ]);
  });
});
