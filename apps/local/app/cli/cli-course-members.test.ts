import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateApiToken } from "@cvm/core/lib/api-token.server";
import { ActingUser, type User } from "@cvm/core/services/acting-user";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { nowMs, toDate } from "@/packages/clock";
import * as schema from "@/db/schema";
import { landOnMain } from "@/test-utils/fixture-branch";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import {
  buildWriteLayer,
  makeRun,
  ndjson,
  one,
  seedWrite,
  stderrError,
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";

let testDb: TestDb;
let s: WriteSeed;
let asLegacy: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let asMatt: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let asRobot: (argv: ReadonlyArray<string>) => Promise<RunResult>;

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

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  asLegacy = makeRun(buildWriteLayer(testDb));
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  await testDb.delete(schema.users).where(eq(schema.users.name, "ada/robot"));
  await testDb.delete(schema.users).where(eq(schema.users.name, "ada"));
  await testDb.insert(schema.users).values({
    id: "user_ada",
    name: "ada",
    displayName: "Ada",
    kind: "person",
  });
  await testDb.insert(schema.users).values({
    id: "user_ada_robot",
    name: "ada/robot",
    displayName: "Ada's robot",
    kind: "agent",
    ownerId: "user_ada",
  });
  s = await seedWrite(testDb);
  asMatt = makeRun(
    buildWriteLayer(testDb, { token: await mintTokenFor("user_matt") })
  );
  asRobot = makeRun(
    buildWriteLayer(testDb, { token: await mintTokenFor("user_ada_robot") })
  );
});

const videoTitle = async () => {
  const [video] = await testDb
    .select({ title: schema.videos.title })
    .from(schema.videos)
    .where(eq(schema.videos.id, s.lessonVideoId));
  return video?.title;
};

const editDraft = (person: string) =>
  asMatt([
    "branch",
    "editor",
    "add",
    "--course",
    s.courseId,
    "--person",
    person,
    "draft",
  ]);

const editCount = async () => (await testDb.select().from(schema.edits)).length;

const expectNotAllowed = (
  result: RunResult,
  fields: { action: string; courseId: string | null }
) => {
  expect(result.exitCode).toBe(10);
  expect(result.stdout).toBe("");
  expect(stderrError(result.stderr)).toMatchObject({
    _tag: "NotAllowedError",
    ...fields,
  });
};

describe("cvm course member", () => {
  it("a Member without Can Merge editing a Video exits 10 and writes nothing", async () => {
    await asMatt(["course", "member", "add", "--person", "ada", s.courseId]);
    const titleBefore = await videoTitle();
    const editsBefore = await editCount();

    const result = await asRobot([
      "video",
      "update",
      "--name",
      "renamed.mp4",
      s.lessonVideoId,
    ]);

    expectNotAllowed(result, { action: "branch.edit", courseId: s.courseId });
    expect(await videoTitle()).toBe(titleBefore);
    expect(await editCount()).toBe(editsBefore);
  });

  it("with Can Merge, the Member edits and Commits, recorded as the Agent", async () => {
    await asMatt([
      "course",
      "member",
      "add",
      "--person",
      "ada",
      "--can-merge",
      s.courseId,
    ]);
    await editDraft("ada");

    const update = await asRobot([
      "video",
      "update",
      "--name",
      "renamed.mp4",
      s.lessonVideoId,
    ]);
    expect(update.stderr).toBe("");
    expect(update.exitCode).toBe(0);
    expect(await videoTitle()).toBe("renamed.mp4");

    const commit = await asRobot([
      "course",
      "commit",
      "--message",
      "v1",
      s.courseId,
    ]);
    expect(commit.exitCode).toBe(0);

    const log = ndjson(
      (await asLegacy(["edit-log", "--user", "ada/robot"])).stdout
    );
    expect(log).toEqual([
      expect.objectContaining({ kind: "commit", action: "commit" }),
      expect.objectContaining({ kind: "video", action: "update" }),
    ]);
  });

  it("refuses a non-Member everything on the Course", async () => {
    expectNotAllowed(
      await asRobot([
        "video",
        "update",
        "--name",
        "renamed.mp4",
        s.lessonVideoId,
      ]),
      { action: "course.read", courseId: s.courseId }
    );
    expectNotAllowed(
      await asRobot(["course", "commit", "--message", "v1", s.courseId]),
      { action: "branch.edit", courseId: null }
    );
  });

  it("lets a Branch Editor Commit the Branch without Can Merge, and keeps work outside any Course to Admins", async () => {
    await asMatt(["course", "member", "add", "--person", "ada", s.courseId]);
    await editDraft("ada");
    expect(
      (await asRobot(["course", "commit", "--message", "v1", s.courseId]))
        .exitCode
    ).toBe(0);

    await asMatt([
      "course",
      "member",
      "set",
      "--person",
      "ada",
      "--can-merge",
      "yes",
      s.courseId,
    ]);
    expectNotAllowed(
      await asRobot([
        "video",
        "update",
        "--name",
        "renamed.mp4",
        s.standaloneActiveId,
      ]),
      { action: "course.read", courseId: null }
    );
  });

  it("an Agent Publishes only with its owner's Can Publish, on a Course whose Agents may merge", async () => {
    await asMatt([
      "course",
      "member",
      "add",
      "--person",
      "ada",
      "--can-merge",
      s.courseId,
    ]);
    await editDraft("ada");
    const commit = one<{ id: string }>(
      (await asRobot(["course", "commit", "--message", "v1", s.courseId]))
        .stdout
    );
    await landOnMain(testDb, s.courseId, commit.id);
    const robot: User = {
      id: "user_ada_robot",
      name: "ada/robot",
      displayName: "Ada's robot",
      kind: "agent",
      owner: { id: "user_ada", name: "ada" },
      isAdmin: false,
    };
    const startPublish = Effect.flatMap(CommitOperationsService, (svc) =>
      svc.startPublish({ courseId: s.courseId, commitId: commit.id })
    ).pipe(
      Effect.provide(
        CommitOperationsService.Default.pipe(
          Layer.provide(
            Layer.succeed(DrizzleService, DrizzleService.make(testDb))
          )
        )
      ),
      Effect.provideService(ActingUser, robot)
    );

    expect(await Effect.runPromise(Effect.flip(startPublish))).toMatchObject({
      _tag: "NotAllowedError",
      action: "publish",
      courseId: s.courseId,
    });

    await asMatt([
      "course",
      "member",
      "set",
      "--person",
      "ada",
      "--can-publish",
      "yes",
      s.courseId,
    ]);
    expect(await Effect.runPromise(Effect.flip(startPublish))).toMatchObject({
      _tag: "NotAllowedError",
      action: "publish",
    });

    await asMatt(["course", "set", "--agents-may-merge", "on", s.courseId]);
    const started = await Effect.runPromise(startPublish);
    expect(started.commit.id).toBe(commit.id);
  });

  it("matt/legacy can still do everything it could before", async () => {
    expect(
      (
        await asLegacy([
          "video",
          "update",
          "--name",
          "legacy.mp4",
          s.lessonVideoId,
        ])
      ).exitCode
    ).toBe(0);
    expect(
      (
        await asLegacy([
          "video",
          "update",
          "--name",
          "standalone.mp4",
          s.standaloneActiveId,
        ])
      ).exitCode
    ).toBe(0);
    expect(
      (await asLegacy(["course", "commit", "--message", "v1", s.courseId]))
        .exitCode
    ).toBe(0);
    expect((await asLegacy(["edit-log"])).exitCode).toBe(0);
    expect((await asLegacy(["course", "list"])).exitCode).toBe(0);
  });

  it("is Admin-only and Person-only", async () => {
    expectNotAllowed(
      await asRobot(["course", "member", "add", "--person", "ada", s.courseId]),
      { action: "members.manage", courseId: null }
    );
    expectNotAllowed(
      await asLegacy([
        "course",
        "member",
        "add",
        "--person",
        "ada",
        s.courseId,
      ]),
      { action: "members.manage", courseId: null }
    );
    const agent = await asMatt([
      "course",
      "member",
      "add",
      "--person",
      "ada/robot",
      s.courseId,
    ]);
    expect(agent.exitCode).toBe(3);
    expect(stderrError(agent.stderr)).toMatchObject({
      _tag: "CourseMemberRefusedError",
      reason: "not-a-person",
    });
  });

  it("lists Members and a Person's Courses, and logs each grant and removal", async () => {
    const added = await asMatt([
      "course",
      "member",
      "add",
      "--person",
      "ada",
      "--can-merge",
      s.courseId,
    ]);
    expect(one(added.stdout)).toMatchObject({
      courseId: s.courseId,
      user: "ada",
      canMerge: true,
      canPublish: false,
      grantedBy: "matt",
    });
    await asMatt([
      "course",
      "member",
      "set",
      "--person",
      "ada",
      "--can-merge",
      "no",
      "--can-publish",
      "yes",
      s.courseId,
    ]);
    expect(
      ndjson((await asMatt(["course", "member", "list", s.courseId])).stdout)
    ).toEqual([
      expect.objectContaining({
        user: "ada",
        canMerge: false,
        canPublish: true,
      }),
    ]);
    expect(
      ndjson(
        (await asMatt(["course", "member", "list", "--person", "ada"])).stdout
      )
    ).toEqual([expect.objectContaining({ courseId: s.courseId })]);

    await asMatt(["course", "member", "remove", "--person", "ada", s.courseId]);
    expect(
      (await asMatt(["course", "member", "list", s.courseId])).stdout
    ).toBe("");

    const log = ndjson(
      (await asLegacy(["edit-log", "--lineage", "user_ada"])).stdout
    );
    const memberEdit = {
      user: "matt",
      courseId: s.courseId,
      kind: "course-member",
    };
    expect(log).toEqual([
      expect.objectContaining({ ...memberEdit, action: "revoke" }),
      expect.objectContaining({ ...memberEdit, action: "revoke" }),
      expect.objectContaining({ ...memberEdit, action: "grant" }),
      expect.objectContaining({ ...memberEdit, action: "grant" }),
    ]);
  });
});
