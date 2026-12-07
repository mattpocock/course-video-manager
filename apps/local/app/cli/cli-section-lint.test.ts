import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import * as schema from "@/db/schema";
import { eq } from "drizzle-orm";
import type { SectionLintReport } from "@/services/section-lint";
import {
  buildReadLayer,
  makeReadRun,
  seedRead,
  type ReadSeed,
  type RunResult,
} from "./cli-read-test-harness";

// ===========================================================================
// cvm section lint — the section-authoring quality bar, enforced.
//
// This verb exists because the bar previously lived only as prose in another
// repo's skill, and an agent kept hand-writing the same throwaway script to
// check the same four things. So each check gets a CLEAN case and a DIRTY
// case here: the dirty case is the exact shape the hand-written script was
// looking for, and the clean case is what stops the check crying wolf.
//
// The read seed gives us: one draft Section, one Lesson ("Welcome") and one
// filmed Video ("intro.mp4"). Learning Goals and further Lessons, Videos and
// Chapters are added per test.
// ===========================================================================

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let s: ReadSeed;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
  run = makeReadRun(buildReadLayer(testDb));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedRead(testDb);
});

const addLearningGoal = async (title: string, order = 1) => {
  const [goal] = await testDb
    .insert(schema.learningGoals)
    .values({
      repoVersionId: s.draftId,
      lessonId: s.lessonId,
      title,
      order,
    })
    .returning();
  return goal!;
};

/** Add a second Lesson with one unfilmed Video. */
const addSecondLesson = async (title: string) => {
  const [lesson] = await testDb
    .insert(schema.lessons)
    .values({ sectionId: s.draftSectionId, title, order: 5 })
    .returning();
  const [video] = await testDb
    .insert(schema.videos)
    .values({
      lessonId: lesson!.id,
      title: `${title}.mp4`,
      originalFootagePath: "f.mp4",
    })
    .returning();
  return { lessonId: lesson!.id, videoId: video!.id };
};

const addChapter = async (videoId: string, name: string, order = "a0") => {
  const [chapter] = await testDb
    .insert(schema.chapters)
    .values({ videoId, name, order })
    .returning();
  if (!chapter) throw new Error("no chapter inserted");
  return chapter;
};

const linkChapter = async (chapterId: string, learningGoalId: string) => {
  await testDb
    .insert(schema.chapterLearningGoals)
    .values({ chapterId, learningGoalId });
};

const parseAs = <T>(stdout: string): T => JSON.parse(stdout) as T;

const report = async () =>
  parseAs<SectionLintReport>((await lint()).res.stdout);

const lint = async () => {
  const res = await run(["section", "lint", s.draftSectionId]);
  expect(res.stderr).toBe("");
  return { res, out: JSON.parse(res.stdout) };
};

describe("section lint", () => {
  it("reports a Learning Goal no Chapter serves, with its id and title", async () => {
    const goal = await addLearningGoal("Understand feedback loops");
    await addSecondLesson("Second");

    const out = await report();

    expect(out.orphanedLearningGoals).toEqual([
      { id: goal.id, title: "Understand feedback loops" },
    ]);
    expect(out.failedChecks).toContain("orphanedLearningGoals");
  });

  it("a goal served by a Chapter in another Section of the Course is served", async () => {
    const goal = await addLearningGoal("Understand feedback loops");
    await addSecondLesson("Second");
    const [otherSection] = await testDb
      .insert(schema.sections)
      .values({ repoVersionId: s.draftId, title: "02-later", order: 9 })
      .returning();
    const [otherLesson] = await testDb
      .insert(schema.lessons)
      .values({ sectionId: otherSection!.id, title: "Later", order: 1 })
      .returning();
    const [otherVideo] = await testDb
      .insert(schema.videos)
      .values({
        lessonId: otherLesson!.id,
        title: "later.mp4",
        originalFootagePath: "f.mp4",
      })
      .returning();
    const chapter = await addChapter(otherVideo!.id, "Far away");
    await linkChapter(chapter.id, goal.id);

    const out = await report();

    expect(out.orphanedLearningGoals).toEqual([]);
  });

  it("still reports the goal when only an archived Chapter serves it", async () => {
    const goal = await addLearningGoal("Understand feedback loops");
    const second = await addSecondLesson("Second");
    const chapter = await addChapter(second.videoId, "Gone");
    await linkChapter(chapter.id, goal.id);
    await testDb
      .update(schema.chapters)
      .set({ archived: true })
      .where(eq(schema.chapters.id, chapter.id));

    const out = await report();

    expect(out.orphanedLearningGoals.map((g) => g.id)).toEqual([goal.id]);
  });

  it("flags a Section with no Learning Goals", async () => {
    const out = await report();

    expect(out.noLearningGoals).toBe(true);
    expect(out.failedChecks).toContain("noLearningGoals");
  });

  it("reports a Chapter of an unfilmed Video that serves no Learning Goal, fully addressed", async () => {
    await addLearningGoal("Understand feedback loops");
    const second = await addSecondLesson("Second");
    const chapter = await addChapter(second.videoId, "The loop");

    const out = await report();

    expect(out.counts.unlinkedChapters).toBe(1);
    expect(out.unlinkedChapters).toEqual([
      {
        id: chapter.id,
        title: "The loop",
        videoId: second.videoId,
        videoTitle: "Second.mp4",
        lessonId: second.lessonId,
        lessonTitle: "Second",
      },
    ]);
    expect(out.failedChecks).toContain("unlinkedChapters");
  });

  it("does not report a Chapter that serves a Learning Goal, and the goal is served", async () => {
    const goal = await addLearningGoal("Understand feedback loops");
    const second = await addSecondLesson("Second");
    const chapter = await addChapter(second.videoId, "The loop");
    await linkChapter(chapter.id, goal.id);

    const out = await report();

    expect(out.unlinkedChapters).toEqual([]);
    expect(out.orphanedLearningGoals).toEqual([]);
  });

  it("does not report a Chapter of a filmed Video", async () => {
    await addLearningGoal("Understand feedback loops");
    await addChapter(s.lessonVideoId, "The loop");

    const out = await report();

    expect(out.unlinkedChapters).toEqual([]);
  });

  it("reports an unserved Learning Goal only in a Section with an unfilmed Video", async () => {
    const goal = await addLearningGoal("Understand feedback loops");

    const allFilmed = await report();
    expect(allFilmed.orphanedLearningGoals).toEqual([]);

    await addSecondLesson("Second");
    const withUnfilmed = await report();
    expect(withUnfilmed.orphanedLearningGoals).toEqual([
      { id: goal.id, title: "Understand feedback loops" },
    ]);
  });

  it("a goal served by a Chapter in another Lesson of the Section is served", async () => {
    const goal = await addLearningGoal("Understand feedback loops");
    const second = await addSecondLesson("Second");
    const chapter = await addChapter(second.videoId, "Elsewhere");
    await linkChapter(chapter.id, goal.id);

    const out = await report();

    expect(out.orphanedLearningGoals).toEqual([]);
  });

  it("a Chapter serving a goal in no Lesson is linked, and the goal is flagged", async () => {
    const [loose] = await testDb
      .insert(schema.learningGoals)
      .values({ repoVersionId: s.draftId, title: "Unplaced", order: 2 })
      .returning();
    if (!loose) throw new Error("no goal inserted");
    const second = await addSecondLesson("Second");
    const chapter = await addChapter(second.videoId, "The loop");
    await linkChapter(chapter.id, loose.id);

    const out = await report();

    expect(out.unlinkedChapters).toEqual([]);
    expect(out.flaggedChapterGoals).toEqual([
      {
        id: chapter.id,
        title: "The loop",
        videoId: second.videoId,
        videoTitle: "Second.mp4",
        lessonId: second.lessonId,
        lessonTitle: "Second",
        learningGoalId: loose.id,
        kind: "noLesson",
      },
    ]);
    expect(out.failedChecks).toContain("flaggedChapterGoals");
    expect(out.counts.flaggedChapterGoals).toBe(1);
  });

  it("flags a goal served from another Lesson than its own", async () => {
    const goal = await addLearningGoal("Understand feedback loops");
    const second = await addSecondLesson("Second");
    const chapter = await addChapter(second.videoId, "Elsewhere");
    await linkChapter(chapter.id, goal.id);

    const out = await report();

    expect(
      out.flaggedChapterGoals.map((f) => [f.id, f.learningGoalId, f.kind])
    ).toEqual([[chapter.id, goal.id, "otherLesson"]]);
  });

  // -------------------------------------------------------------------------
  // The report as a whole
  // -------------------------------------------------------------------------

  it("reports clean:true with every list empty on a fully wired Section", async () => {
    const goal = await addLearningGoal("Understand feedback loops");
    const chapter = await addChapter(s.lessonVideoId, "The loop");
    await linkChapter(chapter.id, goal.id);

    const { res, out } = await lint();

    expect(res.exitCode).toBe(0);
    expect(out.sectionId).toBe(s.draftSectionId);
    expect(out.sectionTitle).toBe("01-intro");
    expect(out.clean).toBe(true);
    expect(out.failedChecks).toEqual([]);
    expect(out.counts).toEqual({
      noLearningGoals: 0,
      orphanedLearningGoals: 0,
      unlinkedChapters: 0,
      flaggedChapterGoals: 0,
    });
  });

  // The load-bearing exit-code decision: findings are DATA. An agent that
  // treated a dirty Section as a command failure would abandon the report it
  // just asked for.
  it("exits 0 even when every check fails", async () => {
    await addLearningGoal("Understand feedback loops");
    const second = await addSecondLesson("Second");
    await addChapter(second.videoId, "The loop");

    const { res, out } = await lint();

    expect(res.exitCode).toBe(0);
    expect(out.clean).toBe(false);
    expect(out.failedChecks).toEqual([
      "orphanedLearningGoals",
      "unlinkedChapters",
    ]);
  });

  it("exits 2 for an unknown section id", async () => {
    const res = await run(["section", "lint", "section_nope"]);

    expect(res.exitCode).toBe(2);
    expect(res.stdout).toBe("");
    expect(JSON.parse(res.stderr)).toMatchObject({
      _tag: "NotFoundError",
      entity: "section",
      id: "section_nope",
    });
  });

  it("exits 2 for an archived section rather than reporting it clean", async () => {
    const res = await run(["section", "lint", s.archivedSectionId]);

    expect(res.exitCode).toBe(2);
    expect(res.stdout).toBe("");
  });
});
