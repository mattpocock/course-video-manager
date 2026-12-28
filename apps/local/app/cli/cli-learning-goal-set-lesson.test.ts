import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import * as schema from "@/db/schema";
import { eq } from "drizzle-orm";
import { toDate } from "@/packages/clock";
import {
  buildWriteLayer,
  makeRun,
  one,
  seedWrite,
  type RunResult,
  type WriteSeed,
  fixtureBranchId,
} from "./cli-write-test-harness";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
  run = makeRun(buildWriteLayer(testDb));
});

let s: WriteSeed;
beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
});

interface Goal {
  id: string;
  lessonId: string | null;
  sectionId: string | null;
  title: string;
  archived: boolean;
}
interface Failure {
  _tag: string;
  entity?: string;
}

const inserted = async <T>(rows: Promise<T[]>): Promise<T> => {
  const [row] = await rows;
  if (row === undefined) throw new Error("Nothing was inserted");
  return row;
};

const draftId = async () =>
  (await inserted(testDb.select().from(schema.sections))).commitId;

const addSection = async (versionId: string, title: string, order: number) =>
  (
    await inserted(
      testDb
        .insert(schema.sections)
        .values({ commitId: versionId, title, order })
        .returning()
    )
  ).id;

const addLesson = async (
  sectionId: string,
  title: string,
  order: number,
  archived = false
) =>
  (
    await inserted(
      testDb
        .insert(schema.lessons)
        .values({ sectionId, title, order, archived })
        .returning()
    )
  ).id;

const createGoal = async (title: string, ...args: string[]) =>
  one<Goal>(
    (
      await run([
        "learning-goal",
        "create",
        "--course",
        s.courseId,
        "--title",
        title,
        ...args,
      ])
    ).stdout
  );

const setLesson = (id: string, ...args: string[]) =>
  run(["learning-goal", "set-lesson", ...args, id]);

describe("learning-goal set-lesson", () => {
  it("--lesson puts a Lesson-less goal in that Lesson and prints the goal", async () => {
    const goal = await createGoal("Free");

    const { stdout, stderr, exitCode } = await setLesson(
      goal.id,
      "--lesson",
      s.lessonId
    );

    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toMatch(/^\{\n/);
    expect(one<Goal>(stdout)).toMatchObject({
      id: goal.id,
      lessonId: s.lessonId,
      sectionId: s.draftSectionId,
      title: "Free",
    });
  });

  it("--lesson moves a goal from one Lesson to another, its Section following", async () => {
    const second = await addSection(await draftId(), "02-next", 2);
    const other = await addLesson(second, "Next", 1);
    const goal = await createGoal("Taught", "--lesson", s.lessonId);

    const { stdout, exitCode } = await setLesson(goal.id, "--lesson", other);

    expect(exitCode).toBe(0);
    expect(one<Goal>(stdout)).toMatchObject({
      lessonId: other,
      sectionId: second,
    });
  });

  it("--none takes a goal out of its Lesson, leaving it with no Section", async () => {
    const goal = await createGoal("Taught", "--lesson", s.lessonId);

    const { stdout, exitCode } = await setLesson(goal.id, "--none");

    expect(exitCode).toBe(0);
    expect(one<Goal>(stdout)).toMatchObject({
      lessonId: null,
      sectionId: null,
    });
    const read = one<Goal>(
      (await run(["learning-goal", "get", goal.id])).stdout
    );
    expect(read.lessonId).toBeNull();
  });

  it("is idempotent: repeating either form changes nothing and succeeds", async () => {
    const goal = await createGoal("Taught", "--lesson", s.lessonId);

    const again = await setLesson(goal.id, "--lesson", s.lessonId);
    expect(again.exitCode).toBe(0);
    expect(one<Goal>(again.stdout).lessonId).toBe(s.lessonId);

    await setLesson(goal.id, "--none");
    const noneAgain = await setLesson(goal.id, "--none");
    expect(noneAgain.exitCode).toBe(0);
    expect(one<Goal>(noneAgain.stdout).lessonId).toBeNull();
  });

  it("an archived Lesson is not found, exit 2, and the goal is unchanged", async () => {
    const archived = await addLesson(s.draftSectionId, "Gone", 2, true);
    const goal = await createGoal("Free");

    const { stdout, stderr, exitCode } = await setLesson(
      goal.id,
      "--lesson",
      archived
    );

    expect(exitCode).toBe(2);
    expect(stdout).toBe("");
    expect(one<Failure>(stderr.trim()).entity).toBe("lesson");
    const read = one<Goal>(
      (await run(["learning-goal", "get", goal.id])).stdout
    );
    expect(read.lessonId).toBeNull();
  });

  it("another Course's Lesson is not found, exit 2", async () => {
    const course = await inserted(
      testDb
        .insert(schema.courses)
        .values({ name: "Beta", slug: "beta" })
        .returning()
    );
    const version = await inserted(
      testDb
        .insert(schema.commits)
        .values({ repoId: course.id, name: "" })
        .returning()
    );
    const foreign = await addLesson(
      await addSection(version.id, "01-other", 1),
      "Elsewhere",
      1
    );
    const goal = await createGoal("Free");

    const { stdout, stderr, exitCode } = await setLesson(
      goal.id,
      "--lesson",
      foreign
    );

    expect(exitCode).toBe(2);
    expect(stdout).toBe("");
    expect(one<Failure>(stderr.trim()).entity).toBe("lesson");
  });

  it("an unknown or deleted goal is not found, exit 2", async () => {
    const unknown = await setLesson("nope", "--none");
    expect(unknown.exitCode).toBe(2);
    expect(one<Failure>(unknown.stderr.trim()).entity).toBe("learningGoal");

    const goal = await createGoal("Doomed");
    await run(["learning-goal", "delete", goal.id]);
    const deleted = await setLesson(goal.id, "--lesson", s.lessonId);
    expect(deleted.exitCode).toBe(2);
    expect(one<Failure>(deleted.stderr.trim()).entity).toBe("learningGoal");
  });

  it("a Commit's goal is refused by the Draft guard, exit 3", async () => {
    const version = await inserted(
      testDb
        .insert(schema.commits)
        .values({
          repoId: s.courseId,
          name: "v1",
          commitState: "committed",
          branchId: await fixtureBranchId(testDb, s.courseId),
        })
        .returning()
    );
    const committed = await inserted(
      testDb
        .insert(schema.learningGoals)
        .values({ commitId: version.id, title: "Shipped", order: 1 })
        .returning()
    );

    const { exitCode, stderr } = await setLesson(committed.id, "--none");

    expect(exitCode).toBe(3);
    expect(one<Failure>(stderr.trim())._tag).toBe("NotDraftError");
  });

  it("both --lesson and --none, or neither, is invalid input, exit 3", async () => {
    const goal = await createGoal("Free");

    const both = await setLesson(goal.id, "--lesson", s.lessonId, "--none");
    const neither = await setLesson(goal.id);

    expect(both.exitCode).toBe(3);
    expect(both.stdout).toBe("");
    expect(neither.exitCode).toBe(3);
    expect(neither.stdout).toBe("");
    const read = one<Goal>(
      (await run(["learning-goal", "get", goal.id])).stdout
    );
    expect(read.lessonId).toBeNull();
  });
});

describe("course graph with Lessons", () => {
  it("lists the live Lessons in Section then Lesson order, leaving out archived ones and archived Sections', and each goal's Lesson", async () => {
    const draft = await draftId();
    const second = await addSection(draft, "02-next", 2);
    const later = await addLesson(second, "Later", 1);
    const secondLesson = await addLesson(s.draftSectionId, "Second", 2);
    await addLesson(s.draftSectionId, "Archived", 3, true);
    const shelved = await addSection(draft, "03-shelved", 3);
    await addLesson(shelved, "In a shelved Section", 1);
    await testDb
      .update(schema.sections)
      .set({ archivedAt: toDate("2024-02-01T00:00:00Z") })
      .where(eq(schema.sections.id, shelved));
    const taught = await createGoal("Taught", "--lesson", later);
    const free = await createGoal("Free");

    const { stdout, exitCode } = await run(["course", "graph", s.courseId]);

    expect(exitCode).toBe(0);
    expect(one(stdout)).toEqual({
      courseId: s.courseId,
      lessons: [
        {
          id: s.lessonId,
          title: "Welcome",
          sectionId: s.draftSectionId,
          order: 1,
        },
        {
          id: secondLesson,
          title: "Second",
          sectionId: s.draftSectionId,
          order: 2,
        },
        { id: later, title: "Later", sectionId: second, order: 1 },
      ],
      goals: [
        {
          id: taught.id,
          title: "Taught",
          priority: 2,
          lessonId: later,
          sectionId: second,
          sectionTitle: "02-next",
        },
        {
          id: free.id,
          title: "Free",
          priority: 2,
          lessonId: null,
          sectionId: null,
          sectionTitle: null,
        },
      ],
      dependencies: [],
    });
  });
});

describe("help", () => {
  it("set-lesson and course graph document their output and exit codes", async () => {
    expect((await run(["learning-goal", "--help"])).stdout).toContain(
      "set-lesson"
    );
    const setHelp = await run(["learning-goal", "set-lesson", "--help"]);
    expect(setHelp.exitCode).toBe(0);
    expect(setHelp.stdout).toContain("--none");
    expect(setHelp.stdout).toContain("exit 2");
    expect(setHelp.stdout).toContain("exit 3");
    const graphHelp = (await run(["course", "graph", "--help"])).stdout;
    expect(graphHelp).toContain("lessons:");
    expect(graphHelp).toContain("lessonId");
  });
});
