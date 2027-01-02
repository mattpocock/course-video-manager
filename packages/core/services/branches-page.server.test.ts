import { FIXTURE_BRANCH } from "../test-utils/fixture-branch.js";
import { describe, expect, it } from "vitest";
import { Cause, Effect, Exit } from "effect";
import { and, asc, eq } from "drizzle-orm";
import * as schema from "../db/schema.js";
import { edits } from "../db/schema-edit.js";
import { ActingUser, type User } from "./acting-user.js";
import { branchesPage } from "./branches-page.server.js";
import { changeRequestPage } from "./change-request-page.server.js";
import { TargetBranch } from "./target-branch.js";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { createBranchOperations } from "./db-branch-operations.server.js";
import {
  commit,
  only,
  run,
  seedCourse,
  testDb,
  useRevertTestDb,
} from "./commit-revert-test-harness.js";

useRevertTestDb();

const person = (name: string, isAdmin = false): User => ({
  id: `user_${name}`,
  name,
  displayName: name,
  kind: "person",
  owner: null,
  isAdmin,
});

const ALICE = person("alice");
const BOB = person("bob");
const ADMIN = person("admin", true);

const as = <A, E>(user: User, effect: Effect.Effect<A, E, ActingUser>) =>
  Effect.runPromise(Effect.provideService(effect, ActingUser, user));

const asExit = <A, E>(user: User, effect: Effect.Effect<A, E, ActingUser>) =>
  Effect.runPromiseExit(Effect.provideService(effect, ActingUser, user));

const ops = () => createBranchOperations(testDb);
const notFixture = (b: { readonly name: string }) => b.name !== FIXTURE_BRANCH;

const page = (user: User, courseId: string) =>
  as(user, branchesPage(testDb, courseId)).then((p) => ({
    ...p,
    open: p.open.filter(notFixture),
    closed: p.closed.filter(notFixture),
  }));

const seedMembers = async () => {
  const seed = await seedCourse();
  await testDb
    .insert(schema.users)
    .values(
      [ALICE, BOB, ADMIN].map(({ owner: _owner, ...u }) => ({
        ...u,
        ownerId: null,
      }))
    )
    .onConflictDoNothing();
  await testDb.insert(schema.courseMembers).values(
    [ALICE, BOB].map((u) => ({
      courseId: seed.course.id,
      userId: u.id,
      canMerge: false,
      canPublish: false,
      grantedById: ADMIN.id,
    }))
  );
  const v1 = await commit(seed.course.id, "v1");
  return { ...seed, v1 };
};

const draftOf = async (branchId: string) =>
  only(
    await testDb
      .select({ id: schema.commits.id })
      .from(schema.commits)
      .where(
        and(
          eq(schema.commits.branchId, branchId),
          eq(schema.commits.commitState, "draft")
        )
      )
  ).id;

const renameVideosIn = (draftId: string, title: string) =>
  testDb.execute(
    `UPDATE "course-video-manager_video" SET title = '${title}' WHERE lesson_id IN (SELECT l.id FROM "course-video-manager_lesson" l JOIN "course-video-manager_section" s ON s.id = l.section_id WHERE s.commit_id = '${draftId}') AND title = 'welcome'`
  );

const branchEdits = () =>
  testDb
    .select({
      userId: edits.userId,
      courseId: edits.courseId,
      branch: edits.branch,
      entityKind: edits.entityKind,
      entityLineage: edits.entityLineage,
      action: edits.action,
    })
    .from(edits)
    .orderBy(asc(edits.at));

describe("Branch writes record Edits", () => {
  it("create, editor add and remove, and delete each append an Edit naming who did it", async () => {
    const seed = await seedMembers();
    const courseId = seed.course.id;
    const branch = await as(ALICE, ops().createBranch(courseId, "rework"));
    await as(ALICE, ops().addBranchEditor(courseId, "rework", "bob"));
    await as(ALICE, ops().addBranchEditor(courseId, "rework", "bob"));
    await as(ALICE, ops().removeBranchEditor(courseId, "rework", "bob"));
    await as(ADMIN, ops().deleteBranch(courseId, "rework"));

    const onBranch = { courseId, branch: "rework" };
    expect(
      (await branchEdits()).filter((e) => e.entityKind.startsWith("branch"))
    ).toEqual([
      {
        ...onBranch,
        userId: ALICE.id,
        entityKind: "branch",
        entityLineage: branch.id,
        action: "create",
      },
      {
        ...onBranch,
        userId: ALICE.id,
        entityKind: "branch-editor",
        entityLineage: BOB.id,
        action: "grant",
      },
      {
        ...onBranch,
        userId: ALICE.id,
        entityKind: "branch-editor",
        entityLineage: BOB.id,
        action: "revoke",
      },
      {
        ...onBranch,
        userId: ADMIN.id,
        entityKind: "branch",
        entityLineage: branch.id,
        action: "delete",
      },
    ]);
  });
});

describe("renaming a Branch", () => {
  const refusal = async (exit: Exit.Exit<unknown, unknown>) => {
    expect(Exit.isFailure(exit)).toBe(true);
    return Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : "";
  };

  it("changes only the name: its Commits, Draft and Change Request stay, and it records an Edit", async () => {
    const seed = await seedMembers();
    const courseId = seed.course.id;
    const rework = await as(ALICE, ops().createBranch(courseId, "rework"));
    await renameVideosIn(await draftOf(rework.id), "welcome, reworked");
    await run(
      Effect.provideService(
        Effect.flatMap(CommitOperationsService, (svc) =>
          svc.commitDraft({ courseId, message: "rework it" })
        ),
        TargetBranch,
        TargetBranch.named("rework")
      )
    );
    const cr = await as(
      ALICE,
      Effect.provideService(
        ops().openChangeRequest(courseId, "Rework the intro", ""),
        TargetBranch,
        TargetBranch.named("rework")
      )
    );
    const before = await as(ALICE, ops().getBranch(rework.id));

    const renamed = await as(
      ALICE,
      ops().renameBranch(courseId, "rework", "rework-v2")
    );

    expect(renamed).toEqual({ ...before, name: "rework-v2" });
    expect((await page(BOB, courseId)).open).toMatchObject([
      {
        name: "rework-v2",
        owner: "alice",
        commitsAhead: 1,
        changeRequest: { id: cr.id, state: "open" },
      },
    ]);
    expect(await as(ALICE, changeRequestPage(testDb, cr.id))).toMatchObject({
      changeRequest: { branch: "rework-v2" },
    });
    const status = await as(
      ALICE,
      Effect.provideService(
        ops().getBranchStatus(courseId),
        TargetBranch,
        TargetBranch.named("rework-v2")
      )
    );
    expect(status).toMatchObject({ branchId: rework.id, commitsAhead: 1 });
    expect(
      (await branchEdits()).filter(
        (e) => e.entityKind === "branch" && e.action === "update"
      )
    ).toEqual([
      {
        userId: ALICE.id,
        courseId,
        branch: "rework-v2",
        entityKind: "branch",
        entityLineage: rework.id,
        action: "update",
      },
    ]);
  });

  it("is for its owner and Admins only", async () => {
    const seed = await seedMembers();
    const courseId = seed.course.id;
    await as(ALICE, ops().createBranch(courseId, "rework"));
    await as(ALICE, ops().addBranchEditor(courseId, "rework", "bob"));

    expect(
      await refusal(
        await asExit(BOB, ops().renameBranch(courseId, "rework", "bobs"))
      )
    ).toContain('bob may not rename Branch "rework"');
    expect((await page(BOB, courseId)).open[0]).toMatchObject({
      name: "rework",
      canRename: false,
    });
    expect((await page(ALICE, courseId)).open[0]?.canRename).toBe(true);

    await as(ADMIN, ops().renameBranch(courseId, "rework", "admins"));
    expect((await page(ALICE, courseId)).open[0]?.name).toBe("admins");
  });

  it("refuses main, a name another open Branch has, and a malformed name; a closed Branch's name is free", async () => {
    const seed = await seedMembers();
    const courseId = seed.course.id;
    await as(ALICE, ops().createBranch(courseId, "rework"));
    await as(ALICE, ops().createBranch(courseId, "fix-typos"));
    await as(ALICE, ops().createBranch(courseId, "old"));
    await as(ALICE, ops().deleteBranch(courseId, "old"));

    expect(
      await refusal(
        await asExit(ADMIN, ops().renameBranch(courseId, "main", "trunk"))
      )
    ).toContain("never renamed");
    expect(
      await refusal(
        await asExit(ALICE, ops().renameBranch(courseId, "rework", "main"))
      )
    ).toContain('"main" is reserved');
    expect(
      await refusal(
        await asExit(ALICE, ops().renameBranch(courseId, "rework", "fix-typos"))
      )
    ).toContain('already has an open Branch named "fix-typos"');
    expect(
      await refusal(
        await asExit(ALICE, ops().renameBranch(courseId, "rework", "no spaces"))
      )
    ).toContain("is not a Branch name");

    await as(ALICE, ops().renameBranch(courseId, "rework", "old"));
    expect((await page(ALICE, courseId)).open.map((b) => b.name)).toEqual([
      "old",
      "fix-typos",
    ]);
  });
});

describe("the Branches page", () => {
  it("lists each open Branch with its owner, editors and counts", async () => {
    const seed = await seedMembers();
    const courseId = seed.course.id;
    const rework = await as(ALICE, ops().createBranch(courseId, "rework"));
    await as(ALICE, ops().addBranchEditor(courseId, "rework", "bob"));
    await renameVideosIn(await draftOf(rework.id), "welcome, reworked");

    const before = await page(ALICE, courseId);
    expect(before.course).toEqual({ id: courseId, name: "Course" });
    expect(before.canCreate).toBe(true);
    expect(before.open).toEqual([
      expect.objectContaining({
        name: "rework",
        owner: "alice",
        editors: ["bob"],
        uncommittedChanges: 1,
        commitsAhead: 0,
        mainMoved: false,
        changeRequest: null,
        canEdit: true,
        canDelete: true,
        canManageEditors: true,
      }),
    ]);
    expect(before.open[0]?.uncommitted).toEqual([
      'Video "welcome, reworked": changed title',
    ]);
    expect(before.closed).toEqual([]);

    await commit(courseId, "v2");
    const after = await page(ALICE, courseId);
    expect(after.open[0]).toMatchObject({
      name: "rework",
      uncommittedChanges: 1,
      commitsAhead: 0,
      mainMoved: true,
    });
  });

  it("is read-only for a Member who doesn't own the Branch, and an Admin may delete it", async () => {
    const seed = await seedMembers();
    const courseId = seed.course.id;
    await as(ALICE, ops().createBranch(courseId, "rework"));

    const bobsView = await page(BOB, courseId);
    expect(bobsView.open[0]).toMatchObject({
      name: "rework",
      owner: "alice",
      canEdit: false,
      canDelete: false,
      canManageEditors: false,
    });
    const refused = await asExit(BOB, ops().deleteBranch(courseId, "rework"));
    expect(Exit.isFailure(refused)).toBe(true);

    expect((await page(ADMIN, courseId)).open[0]).toMatchObject({
      canDelete: true,
      canManageEditors: true,
    });
  });

  it("lists a deleted Branch under closed Branches, with who closed it and when", async () => {
    const seed = await seedMembers();
    const courseId = seed.course.id;
    await as(ALICE, ops().createBranch(courseId, "rework"));
    await as(ALICE, ops().deleteBranch(courseId, "rework"));

    const view = await page(BOB, courseId);
    expect(view.open).toEqual([]);
    expect(view.closed).toMatchObject([
      { name: "rework", owner: "alice", state: "deleted", closedBy: "alice" },
    ]);
    expect(view.closed[0]?.closedAt.valueOf()).toBeGreaterThan(0);
  });

  it("refuses someone who isn't a Member of the Course", async () => {
    const seed = await seedMembers();
    const outsider = person("outsider");
    await testDb
      .insert(schema.users)
      .values({
        id: outsider.id,
        name: outsider.name,
        displayName: outsider.displayName,
        kind: outsider.kind,
        isAdmin: false,
      })
      .onConflictDoNothing();
    const exit = await asExit(outsider, branchesPage(testDb, seed.course.id));
    expect(Exit.isFailure(exit)).toBe(true);
  });

  it("shows each Branch's Change Request, and who may merge or close it", async () => {
    const seed = await seedMembers();
    const courseId = seed.course.id;
    await as(ALICE, ops().createBranch(courseId, "rework"));
    const cr = await as(
      ALICE,
      Effect.provideService(
        ops().openChangeRequest(courseId, "Rework the intro", ""),
        TargetBranch,
        TargetBranch.named("rework")
      )
    );

    expect((await page(BOB, courseId)).open[0]?.changeRequest).toEqual({
      id: cr.id,
      title: "Rework the intro",
      state: "open",
      mergeCommit: null,
      mergedBy: null,
    });
    expect(await as(ALICE, changeRequestPage(testDb, cr.id))).toMatchObject({
      course: { id: courseId, name: "Course" },
      changeRequest: { title: "Rework the intro", branch: "rework" },
      canMerge: false,
      canClose: true,
    });
    const planning = await as(ALICE, changeRequestPage(testDb, cr.id));
    expect(
      [...new Set(planning.merged.entities.map((e) => e.kind))].sort()
    ).toEqual(["lesson", "section"]);
    expect(
      planning.merged.entities
        .filter((e) => e.kind === "lesson")
        .map((e) => e.label)
        .sort()
    ).toEqual(["01.01-welcome", "01.02-setup"]);
    expect(planning.main.entities.map((e) => e.kind)).not.toContain("video");
    expect(await as(BOB, changeRequestPage(testDb, cr.id))).toMatchObject({
      canMerge: false,
      canClose: false,
    });
    expect(await as(ADMIN, changeRequestPage(testDb, cr.id))).toMatchObject({
      canMerge: true,
      canClose: true,
    });

    await as(ALICE, ops().closeChangeRequest(cr.id));
    expect((await page(BOB, courseId)).open[0]?.changeRequest).toMatchObject({
      id: cr.id,
      state: "closed",
    });
    expect(await as(ADMIN, changeRequestPage(testDb, cr.id))).toMatchObject({
      canMerge: false,
      canClose: false,
    });
  });

  it("lists a merged Branch with its Change Request, merge Commit and who merged it", async () => {
    const seed = await seedMembers();
    const courseId = seed.course.id;
    const rework = await as(ALICE, ops().createBranch(courseId, "rework"));
    await renameVideosIn(await draftOf(rework.id), "welcome, reworked");
    const onRework = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.provideService(effect, TargetBranch, TargetBranch.named("rework"));
    await run(
      onRework(
        Effect.flatMap(CommitOperationsService, (svc) =>
          svc.commitDraft({ courseId, message: "rework it" })
        )
      )
    );
    const cr = await as(
      ALICE,
      onRework(ops().openChangeRequest(courseId, "Rework", ""))
    );
    const merged = await as(ADMIN, ops().mergeChangeRequest(cr.id));

    expect((await page(BOB, courseId)).closed).toMatchObject([
      {
        name: "rework",
        state: "merged",
        closedBy: "admin",
        changeRequest: {
          id: cr.id,
          state: "merged",
          mergeCommit: merged.mergeCommit,
        },
      },
    ]);
  });
});
