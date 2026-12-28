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
  seedWrite,
  stderrError,
  type RunResult,
  type WriteSeed,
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

interface ChapterRow {
  id: string;
  name: string;
  learningGoalIds: string[];
}

const present = <T>(row: T | undefined): T => {
  if (row === undefined) throw new Error("expected a row");
  return row;
};

const draftVersionId = async () =>
  present(
    await testDb.query.sections.findFirst({
      where: (t, { eq }) => eq(t.id, s.draftSectionId),
    })
  ).commitId;

const addGoal = async (lessonId: string | null, title: string, order = 1) => {
  const [goal] = await testDb
    .insert(schema.learningGoals)
    .values({ commitId: await draftVersionId(), lessonId, title, order })
    .returning();
  return present(goal);
};

const addChapter = async (videoId: string, title: string) =>
  one<ChapterRow>(
    (await run(["chapter", "add", "--video", videoId, "--title", title])).stdout
  );

const otherLesson = async () => {
  const [section] = await testDb
    .insert(schema.sections)
    .values({
      commitId: await draftVersionId(),
      title: "02-next",
      order: 2,
    })
    .returning();
  const [lesson] = await testDb
    .insert(schema.lessons)
    .values({ sectionId: present(section).id, title: "next", order: 1 })
    .returning();
  return present(lesson);
};

const committedChapterAndGoal = async () => {
  const [course] = await testDb
    .insert(schema.courses)
    .values({ name: "Shipped", slug: "shipped" })
    .returning();
  const [draft] = await testDb
    .insert(schema.commits)
    .values({ repoId: present(course).id, name: "" })
    .returning();
  const [version] = await testDb
    .insert(schema.commits)
    .values({
      repoId: present(course).id,
      name: "v1",
      commitState: "committed",
      branchId: present(draft).branchId,
    })
    .returning();
  const [section] = await testDb
    .insert(schema.sections)
    .values({ commitId: present(version).id, title: "01-intro", order: 1 })
    .returning();
  const [lesson] = await testDb
    .insert(schema.lessons)
    .values({ sectionId: present(section).id, title: "intro", order: 1 })
    .returning();
  const [video] = await testDb
    .insert(schema.videos)
    .values({
      lessonId: present(lesson).id,
      title: "intro.mp4",
      originalFootagePath: "f.mp4",
    })
    .returning();
  const [chapter] = await testDb
    .insert(schema.chapters)
    .values({ videoId: present(video).id, name: "Intro", order: "a0" })
    .returning();
  const [goal] = await testDb
    .insert(schema.learningGoals)
    .values({
      commitId: present(version).id,
      lessonId: present(lesson).id,
      title: "Shipped goal",
      order: 1,
    })
    .returning();
  return { chapterId: present(chapter).id, goalId: present(goal).id };
};

describe("chapter link-goal", () => {
  it("links a Learning Goal of the Chapter's Lesson, shown by get and list", async () => {
    const goal = await addGoal(s.lessonId, "Explain the loop");
    const chapter = await addChapter(s.lessonVideoId, "Intro");
    expect(chapter.learningGoalIds).toEqual([]);

    const r = await run([
      "chapter",
      "link-goal",
      "--learning-goal",
      goal.id,
      chapter.id,
    ]);
    expect(r.exitCode).toBe(0);
    expect(one<ChapterRow>(r.stdout).learningGoalIds).toEqual([goal.id]);

    const got = one<ChapterRow>(
      (await run(["chapter", "get", chapter.id])).stdout
    );
    expect(got.learningGoalIds).toEqual([goal.id]);
    const listed = (
      await run(["chapter", "list", "--video", s.lessonVideoId])
    ).stdout.split("\n");
    expect(one<ChapterRow>(present(listed[0])).learningGoalIds).toEqual([
      goal.id,
    ]);
  });

  it("takes several Learning Goals at once, and linking one twice is not an error", async () => {
    const a = await addGoal(s.lessonId, "A", 1);
    const b = await addGoal(s.lessonId, "B", 2);
    const chapter = await addChapter(s.lessonVideoId, "Intro");
    await run(["chapter", "link-goal", "--learning-goal", a.id, chapter.id]);
    const r = await run([
      "chapter",
      "link-goal",
      "--learning-goal",
      a.id,
      "--learning-goal",
      b.id,
      chapter.id,
    ]);
    expect(r.exitCode).toBe(0);
    expect(new Set(one<ChapterRow>(r.stdout).learningGoalIds)).toEqual(
      new Set([a.id, b.id])
    );
  });

  it("links a Learning Goal of another Lesson, with a warning, not an error", async () => {
    const lesson = await otherLesson();
    const elsewhere = await addGoal(lesson.id, "Elsewhere");
    const chapter = await addChapter(s.lessonVideoId, "Intro");
    const r = await run([
      "chapter",
      "link-goal",
      "--learning-goal",
      elsewhere.id,
      chapter.id,
    ]);
    expect(r.exitCode).toBe(0);
    expect(one<ChapterRow>(r.stdout).learningGoalIds).toEqual([elsewhere.id]);
    expect(r.stderr).toContain(`warning: Learning Goal ${elsewhere.id}`);
    expect(r.stderr).toContain("another Lesson");
  });

  it("links a Learning Goal in no Lesson, with a warning, not an error", async () => {
    const loose = await addGoal(null, "Unplaced");
    const chapter = await addChapter(s.lessonVideoId, "Intro");
    const r = await run([
      "chapter",
      "link-goal",
      "--learning-goal",
      loose.id,
      chapter.id,
    ]);
    expect(r.exitCode).toBe(0);
    expect(one<ChapterRow>(r.stdout).learningGoalIds).toEqual([loose.id]);
    expect(r.stderr).toContain(`warning: Learning Goal ${loose.id}`);
    expect(r.stderr).toContain("no Lesson");
  });

  it("warns about nothing for a Learning Goal of the Video's own Lesson", async () => {
    const goal = await addGoal(s.lessonId, "Here");
    const chapter = await addChapter(s.lessonVideoId, "Intro");
    const r = await run([
      "chapter",
      "link-goal",
      "--learning-goal",
      goal.id,
      chapter.id,
    ]);
    expect(r.exitCode).toBe(0);
    expect(r.stderr).toBe("");
  });

  it("refuses a Learning Goal of another Course (exit 3) and links nothing", async () => {
    const { goalId } = await committedChapterAndGoal();
    const chapter = await addChapter(s.lessonVideoId, "Intro");
    const r = await run([
      "chapter",
      "link-goal",
      "--learning-goal",
      goalId,
      chapter.id,
    ]);
    expect(r.exitCode).toBe(3);
    expect(stderrError<{ _tag: string }>(r.stderr)._tag).toBe(
      "ChapterLearningGoalCrossCourseError"
    );
    expect(await testDb.query.chapterLearningGoals.findMany()).toEqual([]);
  });

  it("refuses any Learning Goal for a Chapter of a Video in no Course", async () => {
    const goal = await addGoal(s.lessonId, "A");
    const chapter = await addChapter(s.standaloneActiveId, "Intro");
    const r = await run([
      "chapter",
      "link-goal",
      "--learning-goal",
      goal.id,
      chapter.id,
    ]);
    expect(r.exitCode).toBe(3);
  });

  it("refuses an archived Learning Goal (exit 3)", async () => {
    const goal = await addGoal(s.lessonId, "A");
    await run(["learning-goal", "delete", goal.id]);
    const chapter = await addChapter(s.lessonVideoId, "Intro");
    const r = await run([
      "chapter",
      "link-goal",
      "--learning-goal",
      goal.id,
      chapter.id,
    ]);
    expect(r.exitCode).toBe(3);
  });

  it("an unknown Learning Goal or Chapter is a not-found (exit 2)", async () => {
    const goal = await addGoal(s.lessonId, "A");
    const chapter = await addChapter(s.lessonVideoId, "Intro");
    expect(
      (
        await run([
          "chapter",
          "link-goal",
          "--learning-goal",
          "lg_missing",
          chapter.id,
        ])
      ).exitCode
    ).toBe(2);
    expect(
      (
        await run([
          "chapter",
          "link-goal",
          "--learning-goal",
          goal.id,
          "chap_missing",
        ])
      ).exitCode
    ).toBe(2);
  });

  it("refuses a Chapter of a Commit, linking or unlinking", async () => {
    const { chapterId, goalId } = await committedChapterAndGoal();
    for (const verb of ["link-goal", "unlink-goal"]) {
      const r = await run([
        "chapter",
        verb,
        "--learning-goal",
        goalId,
        chapterId,
      ]);
      expect(stderrError<{ _tag: string }>(r.stderr)._tag).toBe(
        "NotDraftError"
      );
    }
    expect(await testDb.query.chapterLearningGoals.findMany()).toEqual([]);
  });

  it("needs at least one --learning-goal (exit 3)", async () => {
    const chapter = await addChapter(s.lessonVideoId, "Intro");
    expect((await run(["chapter", "link-goal", chapter.id])).exitCode).toBe(3);
  });
});

describe("chapter unlink-goal", () => {
  it("removes one link and keeps the others; unlinking twice is not an error", async () => {
    const a = await addGoal(s.lessonId, "A", 1);
    const b = await addGoal(s.lessonId, "B", 2);
    const chapter = await addChapter(s.lessonVideoId, "Intro");
    await run([
      "chapter",
      "link-goal",
      "--learning-goal",
      a.id,
      "--learning-goal",
      b.id,
      chapter.id,
    ]);

    const r = await run([
      "chapter",
      "unlink-goal",
      "--learning-goal",
      a.id,
      chapter.id,
    ]);
    expect(r.exitCode).toBe(0);
    expect(one<ChapterRow>(r.stdout).learningGoalIds).toEqual([b.id]);

    const again = await run([
      "chapter",
      "unlink-goal",
      "--learning-goal",
      a.id,
      chapter.id,
    ]);
    expect(again.exitCode).toBe(0);
    expect(one<ChapterRow>(again.stdout).learningGoalIds).toEqual([b.id]);
  });

  it("an archived Learning Goal no longer shows among a Chapter's goals", async () => {
    const goal = await addGoal(s.lessonId, "A");
    const chapter = await addChapter(s.lessonVideoId, "Intro");
    await run(["chapter", "link-goal", "--learning-goal", goal.id, chapter.id]);
    await run(["learning-goal", "delete", goal.id]);
    const got = one<ChapterRow>(
      (await run(["chapter", "get", chapter.id])).stdout
    );
    expect(got.learningGoalIds).toEqual([]);
  });
});
