import { onFixtureBranch } from "../test-utils/fixture-branch.js";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { ActingUser } from "./acting-user.js";
import { CourseOperationsService } from "./db-course-operations.server.js";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { SearchOperationsService } from "./db-search-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";
import { eq, sql } from "drizzle-orm";

let testDb: TestDb;
let testLayer: Layer.Layer<
  CourseOperationsService | CommitOperationsService | SearchOperationsService
>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = Layer.mergeAll(
    CourseOperationsService.Default,
    CommitOperationsService.Default,
    SearchOperationsService.Default
  ).pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const run = <A, E>(
  eff: Effect.Effect<
    A,
    E,
    | CourseOperationsService
    | CommitOperationsService
    | SearchOperationsService
    | ActingUser
  >
) =>
  Effect.runPromise(
    eff.pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("insert returned no row");
  return row;
};

const seedTree = async (versionId: string, label: string) => {
  const section = only(
    await testDb
      .insert(schema.sections)
      .values({ commitId: versionId, order: 1, title: `${label} section` })
      .returning()
  );
  const lesson = only(
    await testDb
      .insert(schema.lessons)
      .values({ sectionId: section.id, order: 1, title: `${label} lesson` })
      .returning()
  );
  const video = only(
    await testDb
      .insert(schema.videos)
      .values({
        lessonId: lesson.id,
        title: `${label} video`,
        originalFootagePath: `/footage/${label}`,
      })
      .returning()
  );
  return { section, lesson, video };
};

const seedDraftOlderThanPublished = async () => {
  const course = only(
    await testDb.insert(schema.courses).values({ name: "Course" }).returning()
  );
  const draft = only(
    await testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: "" })
      .returning()
  );
  const published = only(
    await testDb
      .insert(schema.commits)
      .values({
        repoId: course.id,
        name: "v1",
        commitState: "published",
        createdAt: sql`now() + interval '1 day'`,
      })
      .returning()
  );
  const draftTree = await seedTree(draft.id, "draft");
  const publishedTree = await seedTree(published.id, "published");
  return { course, draft, published, draftTree, publishedTree };
};

describe("reads that mean the Draft, with a newer non-Draft row", () => {
  it("getDraft returns the Draft", async () => {
    const { course, draft } = await seedDraftOlderThanPublished();
    const found = await run(
      Effect.flatMap(CommitOperationsService, (s) =>
        onFixtureBranch(s.getDraft(course.id))
      )
    );
    expect(found?.id).toBe(draft.id);
  });

  it("getCourseWithSlimClipsById without a version reads the Draft", async () => {
    const { course, draft } = await seedDraftOlderThanPublished();
    const result = await run(
      Effect.flatMap(CourseOperationsService, (s) =>
        onFixtureBranch(s.getCourseWithSlimClipsById(course.id))
      )
    );
    expect(result?.versions.map((v) => v.id)).toEqual([draft.id]);
    expect(result?.versions[0]?.sections.map((s) => s.title)).toEqual([
      "draft section",
    ]);
  });

  it("getCourseWithSlimClipsById with a version id still reads that version", async () => {
    const { course, published } = await seedDraftOlderThanPublished();
    const result = await run(
      Effect.flatMap(CourseOperationsService, (s) =>
        onFixtureBranch(s.getCourseWithSlimClipsById(course.id, published.id))
      )
    );
    expect(result?.versions[0]?.sections.map((s) => s.title)).toEqual([
      "published section",
    ]);
  });

  it("getCourseNavigationData reads the Draft", async () => {
    const { course } = await seedDraftOlderThanPublished();
    const result = await run(
      Effect.flatMap(CourseOperationsService, (s) =>
        onFixtureBranch(s.getCourseNavigationData(course.id))
      )
    );
    expect(result.versions[0]?.sections.map((s) => s.title)).toEqual([
      "draft section",
    ]);
  });

  it("getVideoTranscripts reads the Draft's Videos", async () => {
    const { course, draftTree } = await seedDraftOlderThanPublished();
    const transcripts = await run(
      Effect.flatMap(CourseOperationsService, (s) =>
        onFixtureBranch(s.getVideoTranscripts(course.id))
      )
    );
    expect(Object.keys(transcripts)).toEqual([draftTree.video.id]);
  });

  it("getCourseStructureById marks which of its versions is the Draft", async () => {
    const { course, draft } = await seedDraftOlderThanPublished();
    const result = await run(
      Effect.flatMap(CourseOperationsService, (s) =>
        onFixtureBranch(s.getCourseStructureById(course.id))
      )
    );
    const drafts = result.versions.filter((v) => v.commitState === "draft");
    expect(drafts.map((v) => v.id)).toEqual([draft.id]);
  });

  it("search from the top walks the Draft's tree", async () => {
    await seedDraftOlderThanPublished();
    const result = await run(
      Effect.flatMap(SearchOperationsService, (s) =>
        onFixtureBranch(
          s.search({
            root: null,
            query: "section",
            types: new Set(["section"]),
          })
        )
      )
    );
    expect(JSON.stringify(result)).toContain("draft section");
    expect(JSON.stringify(result)).not.toContain("published section");
  });

  it("search under a Course walks the Draft's tree", async () => {
    const { course } = await seedDraftOlderThanPublished();
    const result = await run(
      Effect.flatMap(SearchOperationsService, (s) =>
        onFixtureBranch(
          s.search({
            root: { kind: "course", id: course.id },
            query: "section",
            types: new Set(["section"]),
          })
        )
      )
    );
    expect(JSON.stringify(result)).toContain("draft section");
    expect(JSON.stringify(result)).not.toContain("published section");
  });

  it("Duplicate Course copies the Draft", async () => {
    const { course } = await seedDraftOlderThanPublished();
    const duplicate = await run(
      Effect.flatMap(CourseOperationsService, (s) =>
        onFixtureBranch(
          s.duplicateCourse({ sourceCourseId: course.id, name: "Copy" })
        )
      )
    );
    const newVersions = await testDb.query.commits.findMany({
      where: eq(schema.commits.repoId, duplicate.course.id),
      with: { sections: true },
    });
    expect(newVersions.flatMap((v) => v.sections.map((s) => s.title))).toEqual([
      "draft section",
    ]);
  });
});

describe("reads on main, with no Target Branch", () => {
  it("getCourseNavigationData reads main's head Commit, never a Draft", async () => {
    const { course } = await seedDraftOlderThanPublished();
    const result = await run(
      Effect.flatMap(CourseOperationsService, (s) =>
        s.getCourseNavigationData(course.id)
      )
    );
    expect(result.versions[0]?.sections.map((s) => s.title)).toEqual([
      "published section",
    ]);
  });

  it("getDraft finds no Draft on main", async () => {
    const { course } = await seedDraftOlderThanPublished();
    const found = await run(
      Effect.flatMap(CommitOperationsService, (s) => s.getDraft(course.id))
    );
    expect(found).toBeUndefined();
  });
});

describe("Commit copies the Course's Draft, found by state", () => {
  it("copies from the Draft even when a newer non-Draft row exists", async () => {
    const { course } = await seedDraftOlderThanPublished();
    const result = await run(
      Effect.flatMap(CommitOperationsService, (s) =>
        onFixtureBranch(
          s.commitDraft({ courseId: course.id, name: "v2", description: "" })
        )
      )
    );
    const copied = await testDb.query.sections.findMany({
      where: eq(schema.sections.commitId, result.commit.id),
    });
    expect(copied.map((section) => section.title)).toEqual(["draft section"]);
  });

  it("refuses a Course with no Draft Branch", async () => {
    await seedDraftOlderThanPublished();
    const other = only(
      await testDb.insert(schema.courses).values({ name: "Other" }).returning()
    );
    const error = await run(
      Effect.flip(
        Effect.flatMap(CommitOperationsService, (s) =>
          onFixtureBranch(
            s.commitDraft({ courseId: other.id, name: "v1", description: "" })
          )
        )
      )
    );
    expect(error).toMatchObject({
      _tag: "BranchRefusedError",
      reason: "unknown",
    });
  });
});
