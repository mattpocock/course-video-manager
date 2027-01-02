import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { onFixtureBranch } from "../test-utils/fixture-branch.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import { ActingUser } from "./acting-user.js";
import { BranchOperationsService } from "./db-branch-operations.server.js";
import { CourseOperationsService } from "./db-course-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { assertCopyComplete } from "./version-copy-check.server.js";

const SEED_SQL = readFileSync(
  join(
    import.meta.dirname,
    "../../../.claude/skills/verify-cvm/scripts/verify-tiny-course.sql"
  ),
  "utf-8"
);

const COURSE = "tiny-course";
const HEAD = "tiny-head";
const DRAFT = "tiny-draft";

const withPsqlVariables = (text: string, vars: Record<string, string>) =>
  text
    .replace(/:'(\w+)'/g, (_, name: string) => {
      const value = vars[name];
      if (value === undefined) throw new Error(`No psql variable ${name}`);
      return `'${value.replaceAll("'", "''")}'`;
    })
    .replace(/(?<![:\w]):(\w+)/g, (_, name: string) => {
      const value = vars[name];
      if (value === undefined) throw new Error(`No psql variable ${name}`);
      return value;
    });

let testDb: TestDb;
let layer: Layer.Layer<
  CourseOperationsService | BranchOperationsService | ActingUser
>;

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    CourseOperationsService | BranchOperationsService | ActingUser
  >
) => Effect.runPromise(effect.pipe(Effect.provide(layer)));

const treeOf = (branch?: string) => {
  const read = Effect.flatMap(CourseOperationsService, (courses) =>
    courses.getCourseNavigationData(COURSE)
  );
  return run(branch === undefined ? read : onFixtureBranch(read, branch)).then(
    (course) =>
      course.versions.map((version) => ({
        id: version.id,
        sections: version.sections.map((section) => ({
          title: section.title,
          lessons: section.lessons.map((lesson) => ({
            title: lesson.title,
            videos: lesson.videos.map((video) => video.title),
          })),
        })),
      }))
  );
};

const TINY_TREE = [
  {
    title: "Tiny Section",
    lessons: [{ title: "Tiny Lesson", videos: ["Explainer"] }],
  },
];

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  const drizzle = Layer.succeed(DrizzleService, DrizzleService.make(testDb));
  layer = Layer.mergeAll(
    ActingUser.test,
    CourseOperationsService.Default,
    BranchOperationsService.Default
  ).pipe(Layer.provide(drizzle));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  await testDb.execute(
    sql.raw(
      withPsqlVariables(SEED_SQL, {
        course: COURSE,
        head: HEAD,
        draft: DRAFT,
        name: "Verify Tiny Course",
        source: "/tmp/verify/tiny-course/source.mp4",
        clip_start: "0.5",
        clip_end: "3.0",
      })
    )
  );
});

describe("verify-cvm's Tiny Course seed, shaped for main has no Draft (#3169)", () => {
  it("gives main a head Commit holding the Video", async () => {
    expect(await treeOf()).toEqual([{ id: HEAD, sections: TINY_TREE }]);
  });

  it("starts the draft Branch from main's head, its Draft a complete copy of it", async () => {
    const branches = await run(
      Effect.flatMap(BranchOperationsService, (ops) => ops.listBranches(COURSE))
    );
    const draftBranch = branches.find((branch) => branch.name === "draft");
    expect(draftBranch).toMatchObject({
      state: "open",
      head: { id: HEAD },
      mergeBase: HEAD,
    });
    expect(await treeOf("draft")).toEqual([{ id: DRAFT, sections: TINY_TREE }]);
    await Effect.runPromise(assertCopyComplete(testDb, HEAD, DRAFT));

    const lineages = await testDb.execute<{ commit_id: string; n: number }>(
      sql`SELECT s.commit_id, count(DISTINCT l.lineage_id)::int AS n
          FROM "course-video-manager_section" s
          JOIN "course-video-manager_section" l ON l.lineage_id = s.lineage_id
          WHERE s.commit_id = ${DRAFT} AND l.commit_id = ${HEAD}
          GROUP BY s.commit_id`
    );
    expect(lineages.rows).toEqual([{ commit_id: DRAFT, n: 1 }]);
  });

  it("lets a new Branch be built on it: a Branch made from main starts with the Video", async () => {
    await run(
      Effect.flatMap(BranchOperationsService, (ops) =>
        ops.createBranch(COURSE, "rework")
      )
    );
    const [rework] = await treeOf("rework");
    expect(rework?.sections).toEqual(TINY_TREE);
  });
});
