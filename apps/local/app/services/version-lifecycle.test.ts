import { describe, it, expect, beforeAll } from "vitest";
import { onFixtureBranch, landOnMain } from "@/test-utils/fixture-branch";
import { Effect, Layer } from "effect";
import { ActingUser } from "@cvm/core/services/acting-user";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { clips as clipsTable } from "@/db/schema";
import { publishStatusOf } from "@cvm/core/services/commit";

let testDb: TestDb;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
});

const setup = async () => {
  await truncateAllTables(testDb);

  const drizzleLayer = Layer.succeed(DrizzleService, testDb as any);
  const dbLayer = Layer.mergeAll(
    ActingUser.test,
    CourseOperationsService.Default,
    VideoOperationsService.Default,
    CommitOperationsService.Default,
    LessonSectionOperationsService.Default,
    ClipOperationsService.Default
  ).pipe(Layer.provide(drizzleLayer));

  const run = <A, E>(effect: Effect.Effect<A, E, any>) =>
    Effect.runPromise(
      effect.pipe(Effect.provide(dbLayer) as any)
    ) as Promise<A>;

  const seeded = await run(
    Effect.gen(function* () {
      const courseOps = yield* CourseOperationsService;
      const versionOps = yield* CommitOperationsService;
      const lsOps = yield* LessonSectionOperationsService;
      const videoOps = yield* VideoOperationsService;

      const course = yield* courseOps.createCourse({ name: "test-course" });
      const version = yield* versionOps.createDraft({
        repoId: course.id,
        name: "",
      });
      const [section] = yield* lsOps.createSections({
        commitId: version.id,
        sections: [{ sectionPathWithNumber: "01-intro", sectionNumber: 1 }],
      });
      const [lesson] = yield* lsOps.createLessons(section!.id, [
        { lessonPathWithNumber: "01.01-welcome", lessonNumber: 1 },
      ]);
      const video = yield* videoOps.createVideo(lesson!.id, {
        title: "Problem",
        originalFootagePath: "/tmp/footage.mp4",
      });
      return { course, version, section: section!, lesson: lesson!, video };
    })
  );

  const [clip] = await testDb
    .insert(clipsTable)
    .values({
      videoId: seeded.video.id,
      videoFilename: "recording.mp4",
      sourceStartTime: 0,
      sourceEndTime: 10,
      order: "a0",
      text: "Hello",
      pauseType: "none",
    })
    .returning();

  return { ...seeded, clip: clip!, run };
};

const commit = (courseId: string, name = "v1.0.0") =>
  Effect.flatMap(CommitOperationsService, (versionOps) =>
    onFixtureBranch(
      versionOps.commitDraft({ courseId, message: `${name}\n\nFirst release` })
    )
  ).pipe(
    Effect.tap(({ commit: made }) =>
      Effect.promise(() => landOnMain(testDb, courseId, made.id))
    )
  );

const commitAndPublish = (courseId: string, name = "v1.0.0") =>
  Effect.gen(function* () {
    const versionOps = yield* CommitOperationsService;
    const { commit: made } = yield* commit(courseId, name);
    yield* versionOps.startPublish({ courseId, commitId: made.id });
    return made;
  });

const failureTag = <A>(effect: Effect.Effect<A, any, any>) =>
  effect.pipe(
    Effect.map(() => "no-error"),
    Effect.catchAll((e) => Effect.succeed((e as any)._tag as string))
  );

const only = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected exactly one row");
  return row;
};

const commitTree = async (commitId: string) => {
  const section = only(
    await testDb.query.sections.findMany({
      where: (s, { eq }) => eq(s.commitId, commitId),
      with: { lessons: { with: { videos: { with: { clips: true } } } } },
    })
  );
  const lesson = only(section.lessons);
  const video = only(lesson.videos);
  return { section, lesson, video, clip: only(video.clips) };
};

describe("Commit lifecycle (Draft → Commit → Publish Status)", () => {
  it("Commit records a named Commit and leaves the Draft where it was", async () => {
    const { course, version, section, run } = await setup();

    const versions = await run(
      Effect.gen(function* () {
        const lsOps = yield* LessonSectionOperationsService;
        // A guarded write flips the Draft's hasChanges flag — this is what
        // a real Draft looks like right before it is Committed.
        yield* lsOps.createLessons(section.id, [
          { lessonPathWithNumber: "01.02-second", lessonNumber: 2 },
        ]);
        yield* commit(course.id);
        const versionOps = yield* CommitOperationsService;
        return yield* onFixtureBranch(versionOps.getDraftAndCommits(course.id));
      })
    );

    expect(versions).toHaveLength(2);
    const draft = versions.find((v) => v.id === version.id);
    const made = versions.find((v) => v.id !== version.id);
    expect(draft).toMatchObject({
      name: "",
      commitState: "draft",
      hasChanges: false,
    });
    expect(made).toMatchObject({
      name: "v1.0.0",
      description: "First release",
      commitState: "committed",
    });
  });

  it("starting a Publish refuses while another is in progress", async () => {
    const { course, run } = await setup();

    const tag = await run(
      Effect.gen(function* () {
        const versionOps = yield* CommitOperationsService;
        yield* commitAndPublish(course.id);
        const { commit: next } = yield* commit(course.id, "v1.0.1");
        return yield* failureTag(
          versionOps.startPublish({ courseId: course.id, commitId: next.id })
        );
      })
    );

    expect(tag).toBe("PublishInProgressError");
  });

  it("starting a Publish refuses the Draft", async () => {
    const { course, version, run } = await setup();

    const tag = await run(
      Effect.flatMap(CommitOperationsService, (versionOps) =>
        failureTag(
          versionOps.startPublish({ courseId: course.id, commitId: version.id })
        )
      )
    );

    expect(tag).toBe("NotHeadCommitError");
  });

  it("a Commit's Publish Status goes none, in progress, landed", async () => {
    const { course, run } = await setup();

    const statuses = await run(
      Effect.gen(function* () {
        const versionOps = yield* CommitOperationsService;
        const { commit: made } = yield* commit(course.id);
        const statusOf = () =>
          versionOps
            .getCommitById(made.id)
            .pipe(Effect.map((c) => publishStatusOf(c)));
        const before = yield* statusOf();
        yield* versionOps.startPublish({
          courseId: course.id,
          commitId: made.id,
        });
        const during = yield* statusOf();
        yield* versionOps.landPublish(made.id);
        const after = yield* statusOf();
        return [before, during, after];
      })
    );

    expect(statuses).toEqual(["none", "in_progress", "landed"]);
  });

  it("landing or failing refuses a Commit with no Publish in progress", async () => {
    const { course, version, run } = await setup();

    const result = await run(
      Effect.gen(function* () {
        const versionOps = yield* CommitOperationsService;
        const made = yield* commitAndPublish(course.id);
        yield* versionOps.landPublish(made.id);
        return {
          landAgain: yield* failureTag(versionOps.landPublish(made.id)),
          failLanded: yield* failureTag(versionOps.failPublish(made.id)),
          landDraft: yield* failureTag(versionOps.landPublish(version.id)),
        };
      })
    );

    expect(result).toEqual({
      landAgain: "PublishNotInProgressError",
      failLanded: "PublishNotInProgressError",
      landDraft: "PublishNotInProgressError",
    });
  });

  it("a failed Publish keeps its Commit, failed, and the head can be Published again", async () => {
    const { course, version, run } = await setup();

    const result = await run(
      Effect.gen(function* () {
        const versionOps = yield* CommitOperationsService;
        const made = yield* commitAndPublish(course.id);
        yield* versionOps.failPublish(made.id);
        const failed = yield* versionOps.getCommitById(made.id);
        yield* versionOps.startPublish({
          courseId: course.id,
          commitId: made.id,
        });
        yield* versionOps.landPublish(made.id);
        const landed = yield* versionOps.getCommitById(made.id);
        const versions = yield* onFixtureBranch(
          versionOps.getDraftAndCommits(course.id)
        );
        return { failed, landed, versions };
      })
    );

    expect(publishStatusOf(result.failed)).toBe("failed");
    expect(publishStatusOf(result.landed)).toBe("landed");
    expect(result.versions.map((v) => v.id).sort()).toEqual(
      [version.id, result.landed.id].sort()
    );
  });
});

describe("write-closure (NotDraftError)", () => {
  const publishCommit = (courseId: string) =>
    Effect.gen(function* () {
      const made = yield* commitAndPublish(courseId);
      const versionOps = yield* CommitOperationsService;
      yield* versionOps.landPublish(made.id);
      return made;
    });

  it("rejects section, lesson, video, and clip writes into a Published Commit", async () => {
    const { course, run } = await setup();
    const made = await run(publishCommit(course.id));
    const { section, lesson, video, clip } = await commitTree(made.id);

    const tags = await run(
      Effect.gen(function* () {
        const lsOps = yield* LessonSectionOperationsService;
        const videoOps = yield* VideoOperationsService;
        const clipOps = yield* ClipOperationsService;

        return {
          createSection: yield* failureTag(
            lsOps.createSections({
              commitId: made.id,
              sections: [
                { sectionPathWithNumber: "02-more", sectionNumber: 2 },
              ],
            })
          ),
          renameSection: yield* failureTag(
            lsOps.updateSectionTitle(section.id, "new title", 0)
          ),
          updateLesson: yield* failureTag(
            lsOps.updateLesson(lesson.id, { title: "renamed" }, 0)
          ),
          deleteLesson: yield* failureTag(lsOps.deleteLesson(lesson.id)),
          createVideo: yield* failureTag(
            videoOps.createVideo(lesson.id, {
              title: "Another",
              originalFootagePath: "/tmp/other.mp4",
            })
          ),
          renameVideo: yield* failureTag(
            videoOps.updateVideoTitle({
              videoId: video.id,
              title: "Renamed",
              expectedRev: 0,
            })
          ),
          updateClip: yield* failureTag(
            clipOps.updateClip(clip.id, { text: "edited" })
          ),
          archiveClip: yield* failureTag(clipOps.archiveClip(clip.id)),
          appendClips: yield* failureTag(
            clipOps.appendClips({
              videoId: video.id,
              insertionPoint: { type: "start" },
              clips: [{ inputVideo: "x.mp4", startTime: 0, endTime: 1 }],
            })
          ),
        };
      })
    );

    for (const [name, tag] of Object.entries(tags)) {
      expect(tag, name).toBe("NotDraftError");
    }
  });

  it("still accepts writes through the ids the Draft held before the Commit", async () => {
    const { course, section, video, clip, run } = await setup();

    const result = await run(
      Effect.gen(function* () {
        yield* publishCommit(course.id);
        const lsOps = yield* LessonSectionOperationsService;
        const videoOps = yield* VideoOperationsService;
        const clipOps = yield* ClipOperationsService;
        return {
          renameSection: yield* failureTag(
            lsOps.updateSectionTitle(section.id, "new title", 0)
          ),
          renameVideo: yield* failureTag(
            videoOps.updateVideoTitle({
              videoId: video.id,
              title: "Renamed",
              expectedRev: 0,
            })
          ),
          updateClip: yield* failureTag(
            clipOps.updateClip(clip.id, { text: "edited" })
          ),
        };
      })
    );

    expect(result).toEqual({
      renameSection: "no-error",
      renameVideo: "no-error",
      updateClip: "no-error",
    });
  });
});
