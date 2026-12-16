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
        return action === undefined || !ACTIONS.includes(action);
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
    expect(byAction.get("self.read")).toEqual(["/rpc/user/whoami"]);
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
    expect(byAction.get("admin")).toContain("/rpc/video/createStandaloneVideo");
    expect(byAction.get("draft.edit")).toContain(
      "/rpc/video/updateVideoFields"
    );
  });
});
