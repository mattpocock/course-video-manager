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

  it("opens only the routes a Member's writes need, and keeps the rest Admin-only", () => {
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
    expect(byAction.get("revert")).toEqual(["/rpc/commit/revertHeadCommit"]);
    expect(byAction.get("members.manage")).toEqual([
      "/rpc/course-member/addMember",
      "/rpc/course-member/setMemberRights",
      "/rpc/course-member/removeMember",
      "/rpc/course-member/listMembers",
    ]);
    expect(byAction.get("admin")).toContain("/rpc/edit-log/listEdits");
    expect(byAction.get("admin")).toContain("/rpc/search/search");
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
