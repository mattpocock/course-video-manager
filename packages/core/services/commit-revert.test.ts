import { describe, it, expect } from "vitest";
import { Effect } from "effect";
import { eq } from "drizzle-orm";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { BranchOperationsService } from "./db-branch-operations.server.js";
import { TargetBranch } from "./target-branch.js";
import * as schema from "../db/schema.js";
import {
  run,
  runExit,
  commit,
  revert,
  revertedDraft,
  seedCourse,
  contentOf,
  lessonRow,
  commitV1ThenChangeAndCommitV2,
  testDb,
  useRevertTestDb,
} from "./commit-revert-test-harness.js";

useRevertTestDb();

const mainHead = async (courseId: string) =>
  (
    await run(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getMainBranch(courseId)
      )
    )
  ).head?.id;

const renameLesson = (id: string, title: string) =>
  testDb.update(schema.lessons).set({ title }).where(eq(schema.lessons.id, id));

describe("revertCommit", () => {
  it("reverts the head on a new revert Branch, as a Commit named after it, and opens a Change Request; main does not move", async () => {
    const seed = await seedCourse();
    const { v1, v2 } = await commitV1ThenChangeAndCommitV2(seed);

    const result = await revertedDraft(v2.id);

    expect(result.branch).toBe(`revert-${v2.id.slice(0, 8)}`);
    expect(result.commit?.name).toBe('Revert "v2"');
    expect(result.reverted).toEqual({ id: v2.id, name: "v2" });
    expect(result.restored).toEqual({ id: v1.id, name: "v1" });
    expect(result.conflicts).toEqual([]);
    expect(result.changeRequest).toMatchObject({
      branch: result.branch,
      title: 'Revert "v2"',
      state: "open",
    });
    expect(await contentOf(result.commit?.id ?? "")).toEqual(
      await contentOf(v1.id)
    );
    expect(await contentOf(result.draftId)).toEqual(await contentOf(v1.id));
    expect(await mainHead(seed.course.id)).toBe(v2.id);
  });

  it("reverts an older Commit and keeps every Commit after it", async () => {
    const seed = await seedCourse();
    const { v1, v2, added } = await commitV1ThenChangeAndCommitV2(seed);
    await renameLesson(seed.kept.id, "01.01-hello");
    const v3 = await commit(seed.course.id, "v3");

    const result = await revertedDraft(v2.id);

    const reverted = await contentOf(result.draftId);
    const [section] = reverted.sections;
    expect(section?.title).toBe("01-intro");
    expect(section?.lessons.map((l) => l.title)).toEqual([
      "01.01-hello",
      "01.02-setup",
    ]);
    expect(reverted).not.toEqual(await contentOf(v1.id));
    expect(await mainHead(seed.course.id)).toBe(v3.id);
    expect((await lessonRow(added.id)).archived).toBe(false);
  });

  it("puts Conflicts with later Commits on the revert Branch, with no Commit yet", async () => {
    const seed = await seedCourse();
    const { v2 } = await commitV1ThenChangeAndCommitV2(seed);
    await testDb
      .update(schema.sections)
      .set({ title: "01-begin" })
      .where(eq(schema.sections.id, seed.section.id));
    await commit(seed.course.id, "v3");

    const result = await run(revert(v2.id));

    expect(result.commit).toBeNull();
    expect(result.changeRequest.state).toBe("open");
    expect(
      result.conflicts.map((c) => [c.kind, c.field, c.ours, c.theirs])
    ).toEqual([["section", "title", "01-begin", "01-intro"]]);
  });

  describe("refuses, writing nothing", () => {
    const expectRefused = async (commitId: string, reason: string) => {
      const branchesBefore = await testDb.select().from(schema.branches);
      const exit = await runExit(revert(commitId));
      expect(exit).toMatchObject({
        _tag: "Failure",
        cause: { error: { _tag: "RevertRefusedError", reason } },
      });
      expect(await testDb.select().from(schema.branches)).toEqual(
        branchesBefore
      );
      expect(await testDb.select().from(schema.changeRequests)).toEqual([]);
    };

    it("the first Commit, which has no parent", async () => {
      const seed = await seedCourse();
      const v1 = await commit(seed.course.id, "v1");
      await expectRefused(v1.id, "first-commit");
    });

    it("a Commit whose changes main no longer holds", async () => {
      const seed = await seedCourse();
      await commit(seed.course.id, "v1");
      await renameLesson(seed.kept.id, "01.01-hello");
      const v2 = await commit(seed.course.id, "v2");
      await renameLesson(seed.kept.id, "01.01-welcome");
      await commit(seed.course.id, "v3");
      await expectRefused(v2.id, "nothing-to-revert");
    });

    it("a Commit made on a Branch that has not reached main", async () => {
      const seed = await seedCourse();
      await commit(seed.course.id, "v1");
      const elsewhere = await run(
        Effect.gen(function* () {
          const branches = yield* BranchOperationsService;
          yield* branches.createBranch(seed.course.id, "work");
          const commits = yield* CommitOperationsService;
          return yield* commits
            .commitDraft({
              courseId: seed.course.id,
              name: "elsewhere",
              description: "",
            })
            .pipe(
              Effect.provideService(TargetBranch, TargetBranch.named("work"))
            );
        })
      );
      const branchesBefore = await testDb.select().from(schema.branches);
      const exit = await runExit(revert(elsewhere.commit.id));
      expect(exit).toMatchObject({
        cause: {
          error: { _tag: "RevertRefusedError", reason: "not-on-main" },
        },
      });
      expect(await testDb.select().from(schema.branches)).toEqual(
        branchesBefore
      );
    });

    it("a second Revert of a Commit while its revert Branch is open", async () => {
      const seed = await seedCourse();
      const { v2 } = await commitV1ThenChangeAndCommitV2(seed);
      await run(revert(v2.id));
      const exit = await runExit(revert(v2.id));
      expect(exit).toMatchObject({
        cause: {
          error: { _tag: "RevertRefusedError", reason: "already-reverting" },
        },
      });
    });

    it("the Draft, which is not a Commit", async () => {
      const seed = await seedCourse();
      await commitV1ThenChangeAndCommitV2(seed);
      const exit = await runExit(revert(seed.draft.id));
      expect(exit).toMatchObject({
        cause: { error: { _tag: "NotFoundError" } },
      });
    });
  });
});
