import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { Effect, Exit, Layer } from "effect";
import { eq } from "drizzle-orm";
import { CommitOperationsService } from "./db-commit-operations.server.js";
import { ClipOperationsService } from "./db-clip-operations.server.js";
import { LessonSectionOperationsService } from "./db-lesson-section-operations.server.js";
import { BranchOperationsService } from "./db-branch-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import * as schema from "../db/schema.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
type Services =
  | CommitOperationsService
  | LessonSectionOperationsService
  | ClipOperationsService
  | BranchOperationsService
  | ActingUser;
let layer: Layer.Layer<Services>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  const drizzle = Layer.succeed(DrizzleService, DrizzleService.make(testDb));
  layer = Layer.mergeAll(
    ActingUser.test,
    CommitOperationsService.Default,
    LessonSectionOperationsService.Default,
    ClipOperationsService.Default,
    BranchOperationsService.Default
  ).pipe(Layer.provide(drizzle));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const run = <A, E>(eff: Effect.Effect<A, E, Services>) =>
  Effect.runPromise(eff.pipe(Effect.provide(layer)));

const runExit = <A, E>(eff: Effect.Effect<A, E, Services>) =>
  Effect.runPromiseExit(eff.pipe(Effect.provide(layer)));

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row");
  return row;
};

const pair = <T>(rows: readonly T[]): [T, T] => {
  const [first, second] = rows;
  if (first === undefined || second === undefined) {
    throw new Error("expected two rows");
  }
  return [first, second];
};

async function seedDraftWithLiveAndArchivedRows() {
  const course = only(
    await testDb.insert(schema.courses).values({ name: "Course" }).returning()
  );
  const draft = only(
    await testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: "" })
      .returning()
  );
  const [section, archivedSection] = pair(
    await testDb
      .insert(schema.sections)
      .values([
        { commitId: draft.id, title: "01-intro", order: 1, rev: 3 },
        { commitId: draft.id, title: "02-cut", order: 2 },
      ])
      .returning()
  );
  const [lesson] = pair(
    await testDb
      .insert(schema.lessons)
      .values([
        { sectionId: section.id, title: "01.01-welcome", order: 1, rev: 4 },
        { sectionId: section.id, title: "01.02-cut", order: 2, archived: true },
      ])
      .returning()
  );
  const [video] = pair(
    await testDb
      .insert(schema.videos)
      .values([
        {
          lessonId: lesson.id,
          title: "welcome",
          originalFootagePath: "/footage",
          rev: 5,
        },
        {
          lessonId: lesson.id,
          title: "cut",
          originalFootagePath: "/footage",
          archived: true,
        },
      ])
      .returning()
  );
  await testDb.insert(schema.chapters).values({
    videoId: video.id,
    name: "Intro",
    order: "a0",
    rev: 6,
  });
  const clip = await run(
    Effect.gen(function* () {
      yield* (yield* LessonSectionOperationsService).archiveSection(
        archivedSection.id
      );
      return yield* (yield* ClipOperationsService).createClip({
        videoId: video.id,
        videoFilename: "take.mp4",
        sourceStartTime: 0,
        sourceEndTime: 5,
        text: "hello",
        transcriptWords: [],
        beforeItemId: null,
      });
    })
  );
  return { course, draft, section, clip };
}

const commit = (courseId: string, name: string, description = "") =>
  Effect.flatMap(CommitOperationsService, (svc) =>
    svc.commitDraft({ courseId, name, description })
  );

async function treeOf(versionId: string) {
  const sections = await testDb.query.sections.findMany({
    where: (s, { eq }) => eq(s.commitId, versionId),
    with: {
      lessons: {
        with: { videos: { with: { clips: true, chapters: true } } },
      },
    },
  });
  const lessons = sections.flatMap((s) => s.lessons);
  const videos = lessons.flatMap((l) => l.videos);
  const pick = (rows: Array<{ id: string; rev?: number }>) =>
    rows
      .map((r) => ({ id: r.id, rev: r.rev }))
      .sort((a, b) => a.id.localeCompare(b.id));
  return {
    sections: pick(sections),
    lessons: pick(lessons),
    videos: pick(videos),
    clips: videos
      .flatMap((v) => v.clips)
      .map((c) => c.id)
      .sort(),
    chapters: pick(videos.flatMap((v) => v.chapters)),
    titles: {
      sections: sections.map((s) => s.title).sort(),
      lessons: lessons.map((l) => l.title).sort(),
      videos: videos.map((v) => v.title).sort(),
    },
  };
}

const versionRow = async (id: string) => {
  const row = await testDb.query.commits.findFirst({
    where: (v, { eq }) => eq(v.id, id),
  });
  if (!row) throw new Error(`no Draft or Commit ${id}`);
  return row;
};

describe("commitDraft", () => {
  it("leaves every Draft id and Rev where it was, archived rows included", async () => {
    const seed = await seedDraftWithLiveAndArchivedRows();
    const before = await treeOf(seed.draft.id);

    await run(commit(seed.course.id, "v1"));

    expect(await treeOf(seed.draft.id)).toEqual(before);
    expect(before.titles.sections).toContain("02-cut");
    expect(before.titles.lessons).toContain("01.02-cut");
    expect(before.titles.videos).toContain("cut");
    expect((await versionRow(seed.draft.id)).commitState).toBe("draft");
  });

  it("records a named Commit holding a copy of the live tree, every Rev at 0", async () => {
    const seed = await seedDraftWithLiveAndArchivedRows();

    const { commit: made } = await run(
      commit(seed.course.id, "v1", "First cut")
    );

    expect(made).toMatchObject({
      repoId: seed.course.id,
      name: "v1",
      description: "First cut",
      commitState: "committed",
    });
    const copy = await treeOf(made.id);
    expect(copy.titles).toEqual({
      sections: ["01-intro"],
      lessons: ["01.01-welcome"],
      videos: ["welcome"],
    });
    expect(copy.clips).toHaveLength(1);
    expect(copy.clips).not.toContain(seed.clip.id);
    expect(copy.sections.map((s) => s.id)).not.toContain(seed.section.id);
    for (const row of [
      ...copy.sections,
      ...copy.lessons,
      ...copy.videos,
      ...copy.chapters,
    ]) {
      expect(row.rev).toBe(0);
    }
  });

  it("records the Acting User as the Commit's User, also on the Publish path", async () => {
    const seed = await seedDraftWithLiveAndArchivedRows();

    const { commit: made } = await run(commit(seed.course.id, "v1"));
    const published = await run(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.commitDraftAndStartPublish({
          courseId: seed.course.id,
          name: "v2",
          description: "",
        })
      )
    );

    const testUser = {
      id: ActingUser.testUser.id,
      name: ActingUser.testUser.name,
    };
    expect(made.madeBy).toEqual(testUser);
    for (const id of [made.id, published.commit.id]) {
      expect(await versionRow(id)).toMatchObject({
        madeById: testUser.id,
        madeByBackfilled: false,
      });
    }
    expect((await versionRow(seed.draft.id)).madeById).toBeNull();
  });

  it("clears the Draft's 'has changes' flag, which the next write sets again", async () => {
    const seed = await seedDraftWithLiveAndArchivedRows();
    await testDb
      .update(schema.commits)
      .set({ hasChanges: true })
      .where(eq(schema.commits.id, seed.draft.id));

    await run(commit(seed.course.id, "v1"));
    expect((await versionRow(seed.draft.id)).hasChanges).toBe(false);

    await run(
      Effect.flatMap(LessonSectionOperationsService, (svc) =>
        svc.updateSectionTitle(seed.section.id, "01-renamed", 3)
      )
    );
    expect((await versionRow(seed.draft.id)).hasChanges).toBe(true);
  });

  it("refuses a name another Commit of the Course already wears", async () => {
    const seed = await seedDraftWithLiveAndArchivedRows();
    await run(commit(seed.course.id, "v1"));

    const exit = await runExit(commit(seed.course.id, "v1"));

    expect(exit).toMatchObject({
      _tag: "Failure",
      cause: { error: { _tag: "CommitNameTakenError", name: "v1" } },
    });
    const commits = await run(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getCommits(seed.course.id)
      )
    );
    expect(commits).toHaveLength(1);
  });

  it("refuses a write to a Commit's row with the Draft guard's error", async () => {
    const seed = await seedDraftWithLiveAndArchivedRows();
    const { commit: made } = await run(commit(seed.course.id, "v1"));
    const commitSection = only(
      await testDb.query.sections.findMany({
        where: (s, { eq }) => eq(s.commitId, made.id),
      })
    );

    const exit = await runExit(
      Effect.flatMap(LessonSectionOperationsService, (svc) =>
        svc.updateSectionTitle(commitSection.id, "nope", "unchecked")
      )
    );

    expect(Exit.isFailure(exit)).toBe(true);
    expect(exit).toMatchObject({
      cause: {
        error: { _tag: "NotDraftError", commitState: "committed" },
      },
    });
  });

  it("points each copied Section and Lesson at its same-Lineage row in the parent Commit", async () => {
    const seed = await seedDraftWithLiveAndArchivedRows();
    const { commit: first } = await run(commit(seed.course.id, "v1"));
    const { commit: second } = await run(commit(seed.course.id, "v2"));

    const sectionsOf = (versionId: string) =>
      testDb.query.sections.findMany({
        where: (s, { eq }) => eq(s.commitId, versionId),
        with: { lessons: true },
      });
    const firstSection = only(await sectionsOf(first.id));
    const secondSection = only(await sectionsOf(second.id));

    expect(firstSection.previousCommitSectionId).toBeNull();
    expect(only(firstSection.lessons).previousCommitLessonId).toBeNull();
    expect(secondSection.previousCommitSectionId).toBe(firstSection.id);
    expect(only(secondSection.lessons).previousCommitLessonId).toBe(
      only(firstSection.lessons).id
    );
    expect(secondSection.lineageId).toBe(seed.section.lineageId);
  });

  it("makes the new Commit the Main Branch's head, keeping the same Draft", async () => {
    const seed = await seedDraftWithLiveAndArchivedRows();
    await run(commit(seed.course.id, "v1"));
    const { commit: second } = await run(commit(seed.course.id, "v2"));

    const head = await run(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getMainHead(seed.course.id)
      )
    );
    const draft = await run(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getDraftOrCommitById(seed.draft.id)
      )
    );

    expect(head?.id).toBe(second.id);
    expect(draft.commitState).toBe("draft");
  });

  it("moves main's head on its Branch row and records the Commit before it as its parent", async () => {
    const seed = await seedDraftWithLiveAndArchivedRows();
    const { commit: first } = await run(commit(seed.course.id, "v1"));
    const mainOf = () =>
      run(
        Effect.flatMap(BranchOperationsService, (svc) =>
          svc.listBranches(seed.course.id)
        )
      );
    expect(await mainOf()).toMatchObject([
      { name: "main", owner: null, state: "open", head: { id: first.id } },
    ]);

    const { commit: second } = await run(commit(seed.course.id, "v2"));

    expect(await mainOf()).toMatchObject([
      { name: "main", head: { id: second.id, name: "v2" } },
    ]);
    const parentsOf = (id: string) =>
      run(
        Effect.flatMap(CommitOperationsService, (svc) =>
          svc.getCommitWithSections(id)
        )
      ).then((c) => c.parents);
    expect(await parentsOf(second.id)).toEqual([
      { parentId: first.id, position: 0 },
    ]);
    expect(await parentsOf(first.id)).toEqual([]);
  });
});
