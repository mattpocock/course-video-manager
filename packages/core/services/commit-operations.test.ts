import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { TargetBranch } from "./target-branch.js";
import { Effect, Layer } from "effect";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";
import { sql } from "drizzle-orm";

let testDb: TestDb;
let testLayer: Layer.Layer<CommitOperationsService>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = CommitOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const run = <A, E>(eff: Effect.Effect<A, E, CommitOperationsService>) =>
  Effect.runPromise(eff.pipe(Effect.provide(testLayer)));

const fail = <A, E>(eff: Effect.Effect<A, E, CommitOperationsService>) =>
  Effect.runPromise(eff.pipe(Effect.flip, Effect.provide(testLayer)));

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("insert returned no row");
  return row;
};

const seedCourse = async () => {
  const course = only(
    await testDb.insert(schema.courses).values({ name: "Course" }).returning()
  );
  const row = async (
    name: string,
    commitState: schema.DraftOrCommitState,
    createdAt: string
  ) =>
    only(
      await testDb
        .insert(schema.commits)
        .values({
          repoId: course.id,
          name,
          commitState,
          createdAt: sql`${createdAt}::timestamptz`,
        })
        .returning()
    );
  const first = await row("v1", "published", "2026-01-01T00:00:00Z");
  const second = await row("v2", "published", "2026-02-01T00:00:00Z");
  const draft = await row("", "draft", "2026-03-01T00:00:00Z");
  return { course, first, second, draft };
};

describe("Commits", () => {
  it("lists a Course's Commits newest first, without its Draft", async () => {
    const { course, first, second } = await seedCourse();

    const commits = await run(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getCommits(course.id)
      )
    );

    expect(commits.map((c) => c.id)).toEqual([second.id, first.id]);
  });

  it("reads one Commit by id", async () => {
    const { first } = await seedCourse();

    const commit = await run(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getCommitById(first.id)
      )
    );

    expect(commit).toMatchObject({ id: first.id, name: "v1" });
  });

  it("does not read the Draft as a Commit", async () => {
    const { draft } = await seedCourse();

    const error = await fail(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getCommitById(draft.id)
      )
    );

    expect(error._tag).toBe("NotFoundError");
  });

  it("reads a Commit with its Sections, and refuses the Draft", async () => {
    const { first, draft } = await seedCourse();
    await testDb
      .insert(schema.sections)
      .values({ commitId: first.id, order: 1, title: "Intro" });

    const commit = await run(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getCommitWithSections(first.id)
      )
    );
    const error = await fail(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getCommitWithSections(draft.id)
      )
    );

    expect(commit.sections.map((s) => s.title)).toEqual(["Intro"]);
    expect(error._tag).toBe("NotFoundError");
  });
});

describe("the Draft and the Main Branch", () => {
  it("main has no Draft: a Course's Draft lives on its draft Branch", async () => {
    const { course, draft } = await seedCourse();

    const onMain = await run(
      Effect.flatMap(CommitOperationsService, (svc) => svc.getDraft(course.id))
    );
    const onDraftBranch = await run(
      Effect.provideService(
        Effect.flatMap(CommitOperationsService, (svc) =>
          svc.getDraft(course.id)
        ),
        TargetBranch,
        TargetBranch.named("draft")
      )
    );

    expect(onMain).toBeUndefined();
    expect(onDraftBranch?.id).toBe(draft.id);
  });

  it("reads main's tree as its head Commit", async () => {
    const { course, second } = await seedCourse();

    const head = await run(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getMainHead(course.id)
      )
    );
    const tree = await run(
      Effect.flatMap(CommitOperationsService, (svc) => svc.getTree(course.id))
    );

    expect(head?.id).toBe(second.id);
    expect(tree?.id).toBe(second.id);
  });

  it("has no head on a Course that has never been Committed", async () => {
    const course = only(
      await testDb.insert(schema.courses).values({ name: "New" }).returning()
    );

    const head = await run(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getMainHead(course.id)
      )
    );

    expect(head).toBeUndefined();
  });
});
