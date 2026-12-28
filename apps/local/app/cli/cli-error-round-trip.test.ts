import { Effect } from "effect";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { LearningGoalDependencyOperationsService } from "@/services/db-learning-goal-dependency-operations.server";
import { LessonSectionOperationsService } from "@/services/db-lesson-section-operations.server";
import { PitchOperationsService } from "@/services/db-pitch-operations.server";
import { SearchOperationsService } from "@/services/db-search-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { VideoOperationsService } from "@/services/db-video-operations.server";
import { CourseMemberOperationsService } from "@cvm/core/services/db-course-member-operations.server";
import { generateApiToken } from "@cvm/core/lib/api-token.server";
import { nowMs, toDate } from "@/packages/clock";
import { eq } from "drizzle-orm";
import {
  ClipNotZoomableError,
  LearningGoalDependencyLoopError,
  NotFoundError,
  UnknownDBServiceError,
  StaleWriteError,
  NotDraftError,
  NotAllowedError,
} from "@/services/db-service-errors";
import { VERSION_NOT_DRAFT_MESSAGE } from "@/services/version-not-draft-message";
import * as schema from "@/db/schema";
import {
  createTestDb,
  createUnreachableDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import type { RemoteServices } from "./rpc-layer";
import { CliBranch } from "./branch-flag";
import {
  buildWriteLayer,
  makeRun,
  one,
  type RunResult,
} from "./cli-write-test-harness";

// ===========================================================================
// A typed domain error, raised on the far side of a network, arrives as the
// SAME TAGGED ERROR here.
//
// This is the contract the whole transport rests on. `Effect.flip` and `_tag`
// assertions behave exactly as they did when the services ran in-process, and
// the CLI's exit codes fall out of the tag — so a tag lost on the wire turns
// "that Video does not exist" into "internal error, exit 4" everywhere at
// once, silently. Every verb group is checked, because a group is only as
// covered as the test that names it.
//
// These call the services THROUGH THE CLI'S OWN LAYER, which is HTTP: an error
// reaching an assertion below has been encoded, serialised, sent, parsed and
// rebuilt. Nothing here can pass by accident on an in-process call.
// ===========================================================================

let testDb: TestDb;
let layer: ReturnType<typeof buildWriteLayer>;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;

/** The failure a call came back with, after its round trip. */
const raised = <A, E>(
  effect: Effect.Effect<A, E, RemoteServices>
): Promise<E> =>
  Effect.runPromise(effect.pipe(Effect.flip, Effect.provide(layer)));

const raisedOnDraft = <A, E>(
  effect: Effect.Effect<A, E, RemoteServices>
): Promise<E> =>
  raised(effect.pipe(Effect.locally(CliBranch, { name: "draft", echoes: [] })));

interface PublishedFixture {
  readonly lessonId: string;
  readonly clipId: string;
  readonly versionId: string;
}

/**
 * A Course whose only Version is PUBLISHED — the immutable state every
 * structural write must refuse. Used for the NotDraftError tests.
 */
const seedPublished = async (): Promise<PublishedFixture> => {
  const [course] = await testDb
    .insert(schema.courses)
    .values({ name: "Shipped", slug: "shipped" })
    .returning();
  const [draft] = await testDb
    .insert(schema.commits)
    .values({ repoId: course?.id ?? "", name: "" })
    .returning();
  const [version] = await testDb
    .insert(schema.commits)
    .values({
      repoId: course!.id,
      name: "v1.0.0",
      commitState: "published",
      branchId: draft?.branchId ?? null,
    })
    .returning();
  const [section] = await testDb
    .insert(schema.sections)
    .values({ commitId: version!.id, title: "01-intro", order: 1 })
    .returning();
  const [lesson] = await testDb
    .insert(schema.lessons)
    .values({ sectionId: section!.id, title: "Welcome", order: 1 })
    .returning();
  const [video] = await testDb
    .insert(schema.videos)
    .values({
      lessonId: lesson!.id,
      title: "intro.mp4",
      originalFootagePath: "footage.mp4",
    })
    .returning();
  const [clip] = await testDb
    .insert(schema.clips)
    .values({
      videoId: video!.id,
      videoFilename: "a.mp4",
      sourceStartTime: 0,
      sourceEndTime: 10,
      order: "0001",
      text: "hello",
    })
    .returning();

  return { lessonId: lesson!.id, clipId: clip!.id, versionId: version!.id };
};

/** A standalone Video with one Clip, on the Draft side of the world. */
const seedDraftClip = async (): Promise<string> => {
  const [video] = await testDb
    .insert(schema.videos)
    .values({ title: "standalone.mp4", originalFootagePath: "f.mp4" })
    .returning();
  const [clip] = await testDb
    .insert(schema.clips)
    .values({
      videoId: video!.id,
      videoFilename: "a.mp4",
      sourceStartTime: 0,
      sourceEndTime: 10,
      order: "0001",
      text: "hello",
    })
    .returning();
  return clip!.id;
};

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
  layer = buildWriteLayer(testDb);
  run = makeRun(layer);
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

describe("every verb group rebuilds the error the service raised", () => {
  it("course", async () => {
    const error = await raised(
      Effect.flatMap(CourseOperationsService, (svc) =>
        svc.getCourseById("course_does_not_exist")
      )
    );

    expect(error._tag).toBe("NotFoundError");
    expect(error).toBeInstanceOf(NotFoundError);
  });

  it("draft or commit", async () => {
    const error = await raised(
      Effect.flatMap(CommitOperationsService, (svc) =>
        svc.getDraftOrCommitById("ver_does_not_exist")
      )
    );

    expect(error._tag).toBe("NotFoundError");
    expect(error).toBeInstanceOf(NotFoundError);
  });

  it("section", async () => {
    const error = await raised(
      Effect.flatMap(LessonSectionOperationsService, (svc) =>
        svc.getSectionWithHierarchyById("sec_does_not_exist")
      )
    );

    expect(error._tag).toBe("NotFoundError");
    expect(error).toBeInstanceOf(NotFoundError);
  });

  it("lesson", async () => {
    const error = await raised(
      Effect.flatMap(LessonSectionOperationsService, (svc) =>
        svc.getLessonWithHierarchyById("les_does_not_exist")
      )
    );

    expect(error._tag).toBe("NotFoundError");
    expect(error).toBeInstanceOf(NotFoundError);
  });

  it("video", async () => {
    const error = await raised(
      Effect.flatMap(VideoOperationsService, (svc) =>
        svc.getVideoRowById("vid_does_not_exist")
      )
    );

    expect(error._tag).toBe("NotFoundError");
    expect(error).toBeInstanceOf(NotFoundError);
  });

  it("clip", async () => {
    // A Clip whose scene is not one of the face-only OBS scenes cannot carry a
    // Zoom. The rule lives in the service; only its tag has to survive here.
    const clipId = await seedDraftClip();

    const error = await raised(
      Effect.flatMap(ClipOperationsService, (svc) =>
        svc.setClipZoom(clipId, "subtle")
      )
    );

    expect(error._tag).toBe("ClipNotZoomableError");
    expect(error).toBeInstanceOf(ClipNotZoomableError);
    // The message is what `cvm clip update --zoom` renders as its exit-3
    // explanation, so it has to arrive with the error.
    expect((error as ClipNotZoomableError).message).not.toBe("");
  });

  it("pitch", async () => {
    const error = await raised(
      Effect.flatMap(PitchOperationsService, (svc) =>
        svc.getPitch("pit_does_not_exist")
      )
    );

    expect(error._tag).toBe("NotFoundError");
    expect(error).toBeInstanceOf(NotFoundError);
  });

  it("search", async () => {
    // Search's only failure is the database itself, so this one needs a
    // database that cannot answer.

    const error = await Effect.runPromise(
      Effect.flatMap(SearchOperationsService, (svc) =>
        svc.search({
          root: null,
          query: "anything",
          types: new Set(["course"]),
        })
      ).pipe(
        Effect.flip,
        Effect.provide(buildWriteLayer(createUnreachableDb()))
      )
    );

    expect(error._tag).toBe("UnknownDBServiceError");
    expect(error).toBeInstanceOf(UnknownDBServiceError);
  });
});

describe("what the wire refuses to carry", () => {
  it("drops the cause, which is where a failing SQL statement lives", async () => {
    const error = await Effect.runPromise(
      Effect.flatMap(SearchOperationsService, (svc) =>
        svc.search({
          root: null,
          query: "anything",
          types: new Set(["course"]),
        })
      ).pipe(
        Effect.flip,
        Effect.provide(buildWriteLayer(createUnreachableDb()))
      )
    );

    expect(error._tag).toBe("UnknownDBServiceError");
    // The server logs its own cause. Sending it would put a statement — and
    // sometimes the values in it — in a response body.
    expect((error as UnknownDBServiceError).cause).toBeUndefined();
  });
});

describe("NotDraftError keeps its own message", () => {
  // Its message is a PROTOTYPE GETTER with no setter, not a field. Encoding it
  // would produce a payload that throws on the way back in, so the wire leaves
  // it out and the rebuilt error regenerates it — which only holds while the
  // error is rebuilt as its own CLASS. That is what these two assert.

  it("arrives as the class, with the message it computes for itself", async () => {
    const { lessonId, versionId } = await seedPublished();

    const error = await raisedOnDraft(
      Effect.flatMap(LessonSectionOperationsService, (svc) =>
        svc.updateLesson(lessonId, { title: "edited after publish" }, 0)
      )
    );

    expect(error._tag).toBe("NotDraftError");
    expect(error).toBeInstanceOf(NotDraftError);
    expect((error as NotDraftError).message).toBe(VERSION_NOT_DRAFT_MESSAGE);
    // The fields it was raised with cross too — they say WHICH version and
    // what state it is in, which is what an agent needs to act.
    expect((error as NotDraftError).versionId).toBe(versionId);
    expect((error as NotDraftError).commitState).toBe("published");
  });

  it("reaches an agent's stderr, message and all", async () => {
    const { clipId } = await seedPublished();

    const { stdout, stderr, exitCode } = await run([
      "clip",
      "update",
      "--start",
      "1",
      clipId,
    ]);

    expect(exitCode).toBe(3);
    expect(stdout).toBe("");
    const failure = one<{ _tag: string; message: string }>(stderr.trim());
    expect(failure._tag).toBe("NotDraftError");
    expect(failure.message).toBe(VERSION_NOT_DRAFT_MESSAGE);
  });
});

describe("a Stale Write arrives as itself", () => {
  it("rebuilds the class with the Revs and its message", async () => {
    const [video] = await testDb
      .insert(schema.videos)
      .values({ title: "standalone.mp4", originalFootagePath: "f.mp4", rev: 3 })
      .returning();
    if (video === undefined) throw new Error("insert returned no row");

    const error = await raised(
      Effect.flatMap(VideoOperationsService, (svc) =>
        svc.updateVideoSetupInstructions({
          videoId: video.id,
          setupInstructions: "stale",
          expectedRev: 2,
        })
      )
    );

    expect(error).toBeInstanceOf(StaleWriteError);
    expect(error).toMatchObject({
      noun: "video",
      id: video.id,
      expectedRev: 2,
      currentRev: 3,
      message: "This Video changed elsewhere. Reload to see the latest.",
    });
  });
});

describe("a Learning Goal Dependency loop arrives as itself", () => {
  const inserted = async <T>(rows: Promise<T[]>): Promise<T> => {
    const [row] = await rows;
    if (row === undefined) throw new Error("Nothing was inserted");
    return row;
  };

  it("rebuilds the class with the loop, and the message it computes", async () => {
    const course = await inserted(
      testDb
        .insert(schema.courses)
        .values({ name: "Planned", slug: "planned" })
        .returning()
    );
    const draft = await inserted(
      testDb
        .insert(schema.commits)
        .values({ repoId: course.id, name: "" })
        .returning()
    );
    const section = await inserted(
      testDb
        .insert(schema.sections)
        .values({ commitId: draft.id, title: "01-intro", order: 1 })
        .returning()
    );
    const goal = async (title: string, order: number) =>
      (
        await inserted(
          testDb
            .insert(schema.learningGoals)
            .values({ commitId: section.commitId, title, order })
            .returning()
        )
      ).id;
    const a = await goal("A", 1);
    const b = await goal("B", 2);
    await testDb
      .insert(schema.learningGoalDependencies)
      .values({ dependentId: b, prerequisiteId: a });

    const error = await raisedOnDraft(
      Effect.flatMap(LearningGoalDependencyOperationsService, (svc) =>
        svc.addDependency(a, b)
      )
    );

    expect(error).toBeInstanceOf(LearningGoalDependencyLoopError);
    expect(error).toMatchObject({
      loop: [b, a, b],
      message: `This dependency would close a loop: ${b} -> ${a} -> ${b}`,
    });
  });
});

describe("an authentication failure is not a domain failure", () => {
  it("carries its own tag and its own exit code", async () => {
    const rejected = makeRun(
      buildWriteLayer(testDb, { token: "cvm_deadbeef_nope" })
    );

    const authFailure = await rejected(["video", "get", "vid_nope"]);
    const domainFailure = await run(["video", "get", "vid_nope"]);

    expect(one<{ _tag: string }>(authFailure.stderr.trim())._tag).toBe(
      "AuthenticationError"
    );
    expect(one<{ _tag: string }>(domainFailure.stderr.trim())._tag).toBe(
      "NotFoundError"
    );
    expect(authFailure.exitCode).toBe(5);
    expect(domainFailure.exitCode).toBe(2);
  });
});

describe("a refusal arrives as NotAllowedError, exit 10", () => {
  const asOutsider = async () => {
    await testDb
      .delete(schema.users)
      .where(eq(schema.users.id, "user_outsider"));
    await testDb.insert(schema.users).values({
      id: "user_outsider",
      name: "outsider",
      displayName: "Outsider",
      kind: "person",
    });
    const token = generateApiToken();
    await testDb.insert(schema.apiTokens).values({
      id: token.id,
      tokenHash: token.tokenHash,
      name: "outsider",
      expiresAt: toDate(nowMs() + 60 * 60 * 1000),
      ownerId: "user_outsider",
    });
    return buildWriteLayer(testDb, { token: token.secret });
  };

  it("rebuilds the class with the action, the Course, the User and its message", async () => {
    const outsider = await asOutsider();
    const error = await Effect.runPromise(
      Effect.flatMap(CourseMemberOperationsService, (svc) =>
        svc.listMembers({ courseId: "course_x" })
      ).pipe(Effect.flip, Effect.provide(outsider))
    );

    expect(error).toBeInstanceOf(NotAllowedError);
    expect(error).toMatchObject({
      action: "members.manage",
      courseId: null,
      user: "outsider",
      message: "outsider is not allowed to members.manage",
    });
  });

  it("reaches an agent's stderr with exit 10", async () => {
    const { stdout, stderr, exitCode } = await makeRun(await asOutsider())([
      "edit-log",
    ]);

    expect(exitCode).toBe(10);
    expect(stdout).toBe("");
    expect(one(stderr.trim())).toMatchObject({
      _tag: "NotAllowedError",
      action: "admin",
      message: "outsider is not allowed to do this: it is Admin-only",
    });
  });
});
