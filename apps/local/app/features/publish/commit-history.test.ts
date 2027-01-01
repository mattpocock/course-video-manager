import { describe, expect, it } from "vitest";
import { mainHeadCommitOf, toCommitHistory } from "./commit-history";
import { toDate } from "@/packages/clock";

const commit = (
  overrides: Partial<Parameters<typeof toCommitHistory>[0][number]> = {}
) => ({
  id: "c1",
  message: "v1.0.0",
  commitState: "committed" as const,
  createdAt: toDate("2026-12-01T00:00:00Z"),
  madeBy: { id: "user_ada", name: "ada" },
  madeByBackfilled: false,
  ...overrides,
});

describe("the publish page's Commit list", () => {
  it("shows each Commit by the first line of its Commit Message", () => {
    const rows = toCommitHistory(
      [commit({ message: "Tighten the intro\n\nCut it to one Video." })],
      null
    );

    expect(rows.map((r) => r.name)).toEqual(["Tighten the intro"]);
  });

  it("shows each Commit's short id, so two Commits with one summary are told apart", () => {
    const rows = toCommitHistory(
      [
        commit({ id: "9f8e7d6c-1111-4000-8000-000000000001" }),
        commit({ id: "1a2b3c4d-2222-4000-8000-000000000002" }),
      ],
      null
    );

    expect(rows.map((r) => [r.name, r.shortId])).toEqual([
      ["v1.0.0", "9f8e7d6"],
      ["v1.0.0", "1a2b3c4"],
    ]);
  });

  it("names the User who made each Commit, newest first as given", () => {
    const rows = toCommitHistory(
      [
        commit({
          id: "c2",
          message: "v1.1.0",
          madeBy: { id: "a", name: "ada/robot" },
        }),
        commit(),
      ],
      null
    );

    expect(rows.map((r) => [r.name, r.madeBy])).toEqual([
      ["v1.1.0", "ada/robot"],
      ["v1.0.0", "ada"],
    ]);
  });

  it("flags a User who was backfilled rather than recorded", () => {
    const [row] = toCommitHistory(
      [
        commit({
          madeBy: { id: "user_matt", name: "matt" },
          madeByBackfilled: true,
        }),
      ],
      null
    );

    expect(row?.madeBy).toBe("matt (backfilled)");
  });

  it("says so when no User was recorded", () => {
    const [row] = toCommitHistory([commit({ madeBy: null })], null);

    expect(row?.madeBy).toBe("unknown User");
  });

  it("carries each Commit's Publish Status and when it was made", () => {
    const [row] = toCommitHistory([commit({ commitState: "published" })], null);

    expect(row).toMatchObject({
      id: "c1",
      publishStatus: "landed",
      createdAt: "2026-12-01T00:00:00.000Z",
    });
  });

  it("offers a Revert only for a Commit with a parent to go back to", () => {
    const rows = toCommitHistory(
      [
        commit({ id: "c2", parents: [{ parentId: "c1" }] }),
        commit({ parents: [] }),
      ],
      "c2"
    );

    expect(rows.map((r) => [r.id, r.revertable])).toEqual([
      ["c2", true],
      ["c1", false],
    ]);
  });

  it("offers a Revert only for a Commit in main's history, merged ones included", () => {
    const rows = toCommitHistory(
      [
        commit({ id: "revert", parents: [{ parentId: "merge" }] }),
        commit({
          id: "merge",
          parents: [{ parentId: "c1" }, { parentId: "work" }],
        }),
        commit({ id: "work", parents: [{ parentId: "c1" }] }),
        commit({ parents: [] }),
      ],
      "merge"
    );

    expect(rows.map((r) => [r.id, r.revertable])).toEqual([
      ["revert", false],
      ["merge", true],
      ["work", true],
      ["c1", false],
    ]);
  });

  it("offers no Revert when the course has no main head", () => {
    const rows = toCommitHistory(
      [commit({ id: "c2", parents: [{ parentId: "c1" }] })],
      null
    );

    expect(rows.map((r) => r.revertable)).toEqual([false]);
  });
});

describe("the publish page's head Commit", () => {
  it("is main's head, even when another Branch holds a newer Commit", () => {
    const revertBranchCommit = commit({ id: "c3", message: "revert-c2" });
    const mainHead = commit({ id: "c2", message: "v1.1.0" });

    const head = mainHeadCommitOf(
      [revertBranchCommit, mainHead, commit()],
      "c2"
    );

    expect(head?.message).toBe("v1.1.0");
  });

  it("is nothing before main has a head", () => {
    expect(mainHeadCommitOf([commit()], null)).toBeNull();
  });
});
