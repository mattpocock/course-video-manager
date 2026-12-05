import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { VersionOperationsService } from "./db-version-operations.server.js";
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
    commitState: schema.CourseVersionCommitState,
    createdAt: string
  ) =>
    only(
      await testDb
        .insert(schema.courseVersions)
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
      .values({ repoVersionId: first.id, order: 1, title: "Intro" });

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
  it("reads the Course's Draft", async () => {
    const { course, draft } = await seedCourse();

    const found = await run(
      Effect.flatMap(CommitOperationsService, (svc) => svc.getDraft(course.id))
    );

    expect(found?.id).toBe(draft.id);
  });

  it("derives the Main Branch: its Draft, and its newest Commit as head", async () => {
    const { course, second, draft } = await seedCourse();

    const branch = await run(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getMainBranch(course.id)
      )
    );

    expect(branch.name).toBe("main");
    expect(branch.draft.id).toBe(draft.id);
    expect(branch.head?.id).toBe(second.id);
  });

  it("has no head on a Course that has never been Committed", async () => {
    const course = only(
      await testDb.insert(schema.courses).values({ name: "New" }).returning()
    );
    const draft = only(
      await testDb
        .insert(schema.courseVersions)
        .values({ repoId: course.id, name: "" })
        .returning()
    );

    const branch = await run(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getMainBranch(course.id)
      )
    );

    expect(branch.draft.id).toBe(draft.id);
    expect(branch.head).toBeUndefined();
  });

  it("has no Main Branch for a Course that does not exist", async () => {
    const error = await fail(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getMainBranch("no-such-course")
      )
    );

    expect(error._tag).toBe("NotFoundError");
  });
});

describe("the old names", () => {
  it("are the same service, so an old caller is unchanged", () => {
    expect(CommitOperationsService).toBe(VersionOperationsService);
  });
});
