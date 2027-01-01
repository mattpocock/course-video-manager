import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { ActingUser } from "@cvm/core/services/acting-user";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { generateApiToken } from "@cvm/core/lib/api-token.server";
import { nowMs, toDate } from "@/packages/clock";
import * as schema from "@/db/schema";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { LOCAL_MACHINE_ENV_KEY } from "./env";
import {
  buildWriteLayer,
  makeRun,
  makeTempClipMockupDir,
  ndjson,
  stderrError,
  type RunResult,
} from "./cli-write-test-harness";

interface SeededCourse {
  readonly courseId: string;
  readonly draftId: string;
  readonly commitId: string;
  readonly sectionId: string;
  readonly lessonId: string;
  readonly videoId: string;
  readonly clipId: string;
  readonly chapterId: string;
  readonly goalId: string;
  readonly mockupId: string;
}

let testDb: TestDb;
let a: SeededCourse;
let b: SeededCourse;
let standaloneVideoId: string;
let asLegacy: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let asMatt: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let asAda: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let asRobot: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let asOutsider: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let clipMockupDir: ReturnType<typeof makeTempClipMockupDir>;

const only = <T>(rows: ReadonlyArray<T>): T => {
  const [row] = rows;
  if (row === undefined) throw new Error("expected one inserted row");
  return row;
};

const mintTokenFor = async (ownerId: string) => {
  const token = generateApiToken();
  await testDb.insert(schema.apiTokens).values({
    id: token.id,
    tokenHash: token.tokenHash,
    name: `token for ${ownerId}`,
    expiresAt: toDate(nowMs() + 60 * 60 * 1000),
    ownerId,
  });
  return token.secret;
};

const seedCourse = async (name: string): Promise<SeededCourse> => {
  const course = only(
    await testDb
      .insert(schema.courses)
      .values({ name, slug: name.toLowerCase() })
      .returning()
  );
  const draft = only(
    await testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: "" })
      .returning()
  );
  const commit = only(
    await testDb
      .insert(schema.commits)
      .values({
        repoId: course.id,
        name: `${name} v1`,
        message: `${name} v1`,
        commitState: "committed",
      })
      .returning()
  );
  const section = only(
    await testDb
      .insert(schema.sections)
      .values({ commitId: draft.id, title: `01-${name}-section`, order: 1 })
      .returning()
  );
  const lesson = only(
    await testDb
      .insert(schema.lessons)
      .values({ sectionId: section.id, title: `${name} lesson`, order: 1 })
      .returning()
  );
  const video = only(
    await testDb
      .insert(schema.videos)
      .values({
        lessonId: lesson.id,
        title: `${name}-video.mp4`,
        originalFootagePath: "footage.mp4",
      })
      .returning()
  );
  const clip = await Effect.runPromise(
    Effect.flatMap(ClipOperationsService, (clips) =>
      clips.createClip({
        videoId: video.id,
        videoFilename: "a.mp4",
        sourceStartTime: 0,
        sourceEndTime: 10,
        text: `${name} words`,
        transcriptWords: [],
        beforeItemId: null,
      })
    ).pipe(
      Effect.provide(
        ClipOperationsService.Default.pipe(
          Layer.provide(
            Layer.succeed(DrizzleService, DrizzleService.make(testDb))
          )
        )
      ),
      Effect.provide(ActingUser.matt)
    )
  );
  const chapter = only(
    await testDb
      .insert(schema.chapters)
      .values({ videoId: video.id, name: `${name} chapter`, order: "0002" })
      .returning()
  );
  const goal = only(
    await testDb
      .insert(schema.learningGoals)
      .values({
        commitId: draft.id,
        lessonId: lesson.id,
        title: `${name} goal`,
        order: 1,
      })
      .returning()
  );
  const mockup = only(
    await testDb
      .insert(schema.clipMockups)
      .values({
        videoId: video.id,
        line: `${name} line`,
        imagePath: "a.png",
        order: "a1",
      })
      .returning()
  );
  return {
    courseId: course.id,
    draftId: draft.id,
    commitId: commit.id,
    sectionId: section.id,
    lessonId: lesson.id,
    videoId: video.id,
    clipId: clip.id,
    chapterId: chapter.id,
    goalId: goal.id,
    mockupId: mockup.id,
  };
};

const readVerbs = (c: SeededCourse): ReadonlyArray<ReadonlyArray<string>> => [
  ["course", "get", c.courseId],
  ["course", "tree", c.courseId],
  ["course", "transcripts", c.courseId],
  ["course", "graph", c.courseId],
  ["course", "search", c.courseId, "a"],
  ["commit", "list", "--course", c.courseId],
  ["commit", "get", c.commitId.slice(0, 7)],
  ["section", "list", "--course", c.courseId],
  ["section", "get", c.sectionId],
  ["section", "tree", c.sectionId],
  ["section", "search", c.sectionId, "a"],
  ["section", "lint", c.sectionId],
  ["lesson", "list", "--section", c.sectionId],
  ["lesson", "get", c.lessonId],
  ["lesson", "tree", c.lessonId],
  ["lesson", "search", c.lessonId, "a"],
  ["video", "get", c.videoId],
  ["video", "tree", c.videoId],
  ["video", "transcript", c.videoId],
  ["video", "chapters", c.videoId],
  ["clip", "list", "--video", c.videoId],
  ["clip", "get", c.clipId],
  ["clip", "words", c.clipId],
  ["clip", "layer", "list", c.clipId],
  ["chapter", "list", "--video", c.videoId],
  ["chapter", "get", c.chapterId],
  ["clip-mockup", "list", "--video", c.videoId],
  ["clip-mockup", "get", c.mockupId],
  ["learning-goal", "list", "--course", c.courseId],
  ["learning-goal", "get", c.goalId],
  ["learning-goal", "deps", c.goalId],
];

const succeeds = (result: RunResult) => {
  expect(result.stderr).toBe("");
  expect(result.exitCode).toBe(0);
};

const refusedOn = (result: RunResult, courseId: string | null) => {
  expect(result.exitCode).toBe(10);
  expect(result.stdout).toBe("");
  expect(stderrError(result.stderr)).toMatchObject({
    _tag: "NotAllowedError",
    action: "course.read",
    courseId,
  });
};

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  asLegacy = makeRun(buildWriteLayer(testDb));
  clipMockupDir = makeTempClipMockupDir();
  vi.stubEnv(LOCAL_MACHINE_ENV_KEY, "true");
});

afterAll(() => {
  clipMockupDir.cleanup();
  vi.unstubAllEnvs();
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  for (const name of ["ada/robot", "ada", "bo"]) {
    await testDb.delete(schema.users).where(eq(schema.users.name, name));
  }
  await testDb.insert(schema.users).values([
    { id: "user_ada", name: "ada", displayName: "Ada", kind: "person" },
    { id: "user_bo", name: "bo", displayName: "Bo", kind: "person" },
  ]);
  await testDb.insert(schema.users).values({
    id: "user_ada_robot",
    name: "ada/robot",
    displayName: "Ada's robot",
    kind: "agent",
    ownerId: "user_ada",
  });
  a = await seedCourse("Alpha");
  b = await seedCourse("Beta");
  const standalone = only(
    await testDb
      .insert(schema.videos)
      .values({ title: "standalone-a.mp4", originalFootagePath: "f.mp4" })
      .returning()
  );
  standaloneVideoId = standalone.id;

  asMatt = makeRun(
    buildWriteLayer(testDb, { token: await mintTokenFor("user_matt") })
  );
  asAda = makeRun(
    buildWriteLayer(testDb, { token: await mintTokenFor("user_ada") })
  );
  asRobot = makeRun(
    buildWriteLayer(testDb, { token: await mintTokenFor("user_ada_robot") })
  );
  asOutsider = makeRun(
    buildWriteLayer(testDb, { token: await mintTokenFor("user_bo") })
  );
  await asMatt(["course", "member", "add", "--person", "ada", a.courseId]);
});

describe("a Member reads only their Courses", () => {
  it("reads every Course-scoped entity of their own Course", async () => {
    for (const argv of readVerbs(a)) {
      const result = await asAda(argv);
      expect({
        argv,
        exitCode: result.exitCode,
        stderr: result.stderr,
      }).toEqual({ argv, exitCode: 0, stderr: "" });
    }
  });

  it("gets exit 10 naming the other Course on every read of it", async () => {
    for (const argv of readVerbs(b)) {
      const result = await asAda(argv);
      expect({ argv, exitCode: result.exitCode }).toEqual({
        argv,
        exitCode: 10,
      });
      refusedOn(result, b.courseId);
    }
  });

  it("reads as their Agent too, with the same limits", async () => {
    succeeds(await asRobot(["video", "get", a.videoId]));
    refusedOn(await asRobot(["video", "get", b.videoId]), b.courseId);
  });

  it("is refused a Video outside any Course", async () => {
    refusedOn(await asAda(["video", "get", standaloneVideoId]), null);
  });

  it("never sees another Course in a list", async () => {
    const list = await asAda(["course", "list"]);
    succeeds(list);
    expect(ndjson(list.stdout)).toEqual([
      expect.objectContaining({ id: a.courseId }),
    ]);

    await testDb
      .update(schema.courses)
      .set({ archived: true })
      .where(eq(schema.courses.id, b.courseId));
    const archived = await asAda(["course", "list", "--archived"]);
    succeeds(archived);
    expect(archived.stdout).toBe("");
  });

  it("never sees another Course, a Pitch or a Standalone Video in a search", async () => {
    const pitch = only(
      await testDb
        .insert(schema.pitches)
        .values({ title: "a pitch" })
        .returning()
    );
    const outside = [b.courseId, pitch.id, standaloneVideoId];

    const everything = await asMatt(["search", "a"]);
    for (const id of [a.courseId, ...outside]) {
      expect(everything.stdout).toContain(id);
    }

    const result = await asAda(["search", "a"]);
    succeeds(result);
    expect(result.stdout).toContain(a.videoId);
    for (const id of outside) expect(result.stdout).not.toContain(id);
  });

  it("a Person who is a Member of nothing lists nothing and reads nothing", async () => {
    const list = await asOutsider(["course", "list"]);
    succeeds(list);
    expect(list.stdout).toBe("");
    const search = await asOutsider(["search", "a"]);
    succeeds(search);
    expect(search.stdout).toBe("");
    refusedOn(await asOutsider(["video", "get", a.videoId]), a.courseId);
  });
});

describe("Admins read everything as before", () => {
  it.each([
    ["matt", () => asMatt],
    ["matt/legacy", () => asLegacy],
  ])("%s reads both Courses and work outside them", async (_name, run) => {
    for (const argv of [...readVerbs(a), ...readVerbs(b)]) {
      const result = await run()(argv);
      expect({
        argv,
        exitCode: result.exitCode,
        stderr: result.stderr,
      }).toEqual({ argv, exitCode: 0, stderr: "" });
    }
    succeeds(await run()(["video", "get", standaloneVideoId]));
    const list = (await run()(["course", "list"])).stdout;
    expect(list).toContain(a.courseId);
    expect(list).toContain(b.courseId);
  });
});
