import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import * as schema from "@/db/schema";
import {
  buildWriteLayer,
  makeRun,
  one,
  type RunResult,
} from "./cli-write-test-harness";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  run = makeRun(buildWriteLayer(testDb));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("insert returned no row");
  return row;
};

const seed = async () => {
  const course = only(
    await testDb.insert(schema.courses).values({ name: "Course" }).returning()
  );
  const version = only(
    await testDb
      .insert(schema.courseVersions)
      .values({ repoId: course.id, name: "" })
      .returning()
  );
  const section = only(
    await testDb
      .insert(schema.sections)
      .values({ repoVersionId: version.id, title: "Section", order: 1 })
      .returning()
  );
  const lesson = only(
    await testDb
      .insert(schema.lessons)
      .values({ sectionId: section.id, order: 1, title: "lesson" })
      .returning()
  );
  const otherLesson = only(
    await testDb
      .insert(schema.lessons)
      .values({ sectionId: section.id, order: 2, title: "other" })
      .returning()
  );
  const video = only(
    await testDb
      .insert(schema.videos)
      .values({
        lessonId: lesson.id,
        title: "Video",
        originalFootagePath: "footage.mp4",
      })
      .returning()
  );
  return {
    section: section.id,
    lesson: lesson.id,
    otherLesson: otherLesson.id,
    video: video.id,
  };
};

interface Noun {
  readonly noun: "section" | "lesson" | "video";
  readonly update: (id: string, value: string) => string[];
  readonly field: (row: Record<string, unknown>) => unknown;
}

const NOUNS: readonly Noun[] = [
  {
    noun: "section",
    update: (id, value) => ["section", "rename", "--title", value, id],
    field: (row) => row.title,
  },
  {
    noun: "lesson",
    update: (id, value) => ["lesson", "update", "--description", value, id],
    field: (row) => row.description,
  },
  {
    noun: "video",
    update: (id, value) => [
      "video",
      "update",
      "--setup-instructions",
      value,
      id,
    ],
    field: (row) => row.setupInstructions,
  },
];

const withRev = (argv: string[], rev: number) => [
  ...argv.slice(0, 2),
  "--expected-rev",
  String(rev),
  ...argv.slice(2),
];

describe.each(NOUNS)("cvm $noun", ({ noun, update, field }) => {
  const idOf = (ids: Awaited<ReturnType<typeof seed>>) => ids[noun];

  it("get prints the Rev", async () => {
    const ids = await seed();

    const got = await run([noun, "get", idOf(ids)]);

    expect(got.exitCode).toBe(0);
    expect(one(got.stdout)).toMatchObject({ rev: 0 });
  });

  it("a fresh --expected-rev write lands and prints the next Rev", async () => {
    const ids = await seed();

    const first = await run(withRev(update(idOf(ids), "one"), 0));
    const second = await run(withRev(update(idOf(ids), "two"), 1));

    expect(first.exitCode).toBe(0);
    expect(one(first.stdout)).toMatchObject({ rev: 1 });
    expect(second.exitCode).toBe(0);
    expect(field(one(second.stdout))).toBe("two");
    expect(one(second.stdout)).toMatchObject({ rev: 2 });
  });

  it("a stale --expected-rev write exits 8 and writes nothing", async () => {
    const ids = await seed();
    await run(update(idOf(ids), "theirs"));

    const stale = await run(withRev(update(idOf(ids), "mine"), 0));

    expect(stale.exitCode).toBe(8);
    expect(stale.stdout).toBe("");
    expect(JSON.parse(stale.stderr)).toMatchObject({
      _tag: "StaleWriteError",
      noun,
      id: idOf(ids),
      expectedRev: 0,
      currentRev: 1,
    });
    const after = one((await run([noun, "get", idOf(ids)])).stdout);
    expect(field(after)).toBe("theirs");
    expect(after).toMatchObject({ rev: 1 });
  });

  it("a write without --expected-rev still bumps the Rev", async () => {
    const ids = await seed();

    const first = await run(update(idOf(ids), "one"));
    const second = await run(update(idOf(ids), "two"));

    expect(one(first.stdout)).toMatchObject({ rev: 1 });
    expect(one(second.stdout)).toMatchObject({ rev: 2 });
  });
});

describe("cvm video update with several fields", () => {
  it("checks the Rev once and lands every field", async () => {
    const ids = await seed();

    const updated = await run([
      "video",
      "update",
      "--expected-rev",
      "0",
      "--name",
      "Renamed",
      "--body",
      "body",
      "--description",
      "desc",
      "--setup-instructions",
      "- [ ] Open the editor",
      ids.video,
    ]);

    expect(updated.exitCode).toBe(0);
    expect(one(updated.stdout)).toMatchObject({
      title: "Renamed",
      body: "body",
      description: "desc",
      setupInstructions: "- [ ] Open the editor",
    });
  });

  it("refuses every field on a stale Rev", async () => {
    const ids = await seed();
    await run(["video", "update", "--setup-instructions", "theirs", ids.video]);

    const stale = await run([
      "video",
      "update",
      "--expected-rev",
      "0",
      "--name",
      "Mine",
      "--setup-instructions",
      "mine",
      ids.video,
    ]);

    expect(stale.exitCode).toBe(8);
    expect(one((await run(["video", "get", ids.video])).stdout)).toMatchObject({
      title: "Video",
      setupInstructions: "theirs",
      rev: 1,
    });
  });
});

describe("moves leave the Rev alone", () => {
  it("a Lesson move keeps an --expected-rev from before it valid", async () => {
    const ids = await seed();

    const moved = await run([
      "lesson",
      "move",
      "--after",
      ids.otherLesson,
      ids.lesson,
    ]);
    const saved = await run(
      withRev(["lesson", "update", "--description", "d", ids.lesson], 0)
    );

    expect(moved.exitCode).toBe(0);
    expect(saved.exitCode).toBe(0);
  });
});
