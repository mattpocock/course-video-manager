import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { branches } from "../db/schema.js";
import { TargetBranch } from "../services/target-branch.js";
import type { TestDb } from "./test-postgres.js";

export const FIXTURE_BRANCH = "draft";

export const onFixtureBranch = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  name: string = FIXTURE_BRANCH
): Effect.Effect<A, E, Exclude<R, TargetBranch>> =>
  Effect.provideService(effect, TargetBranch, TargetBranch.named(name));

export const landOnMain = async (
  db: TestDb,
  courseId: string,
  commitId: string,
  from: string = FIXTURE_BRANCH
) => {
  await db
    .update(branches)
    .set({ headCommitId: commitId })
    .where(
      and(
        eq(branches.courseId, courseId),
        eq(branches.name, "main"),
        eq(branches.state, "open")
      )
    );
  await db
    .update(branches)
    .set({ mergeBaseCommitId: commitId })
    .where(
      and(
        eq(branches.courseId, courseId),
        eq(branches.name, from),
        eq(branches.state, "open")
      )
    );
};
