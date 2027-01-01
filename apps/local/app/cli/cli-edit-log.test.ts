import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { ClipOperationsService } from "@/services/db-clip-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { ActingUser } from "@cvm/core/services/acting-user";
import type { EditEntityKind } from "@cvm/core/db/schema-edit";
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
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";
import { landOnMain } from "@/test-utils/fixture-branch";

let testDb: TestDb;
let seedLayer: Layer.Layer<ClipOperationsService | ActingUser>;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  seedLayer = ClipOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb))),
    Layer.merge(ActingUser.test)
  );
  run = makeRun(buildWriteLayer(testDb));
});

let s: WriteSeed;
beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
});

type Kind = EditEntityKind;
type Action = (typeof schema.edits.$inferSelect)["action"];

const firstOf = async <T>(rows: Promise<T[]>): Promise<T> => {
  const [row] = await rows;
  if (row === undefined) throw new Error("no such row");
  return row;
};

const lineageOf = async (kind: Kind, id: string): Promise<string> => {
  switch (kind) {
    case "section":
      return (
        await firstOf(
          testDb
            .select()
            .from(schema.sections)
            .where(eq(schema.sections.id, id))
        )
      ).lineageId;
    case "lesson":
      return (
        await firstOf(
          testDb.select().from(schema.lessons).where(eq(schema.lessons.id, id))
        )
      ).lineageId;
    case "video":
      return (
        await firstOf(
          testDb.select().from(schema.videos).where(eq(schema.videos.id, id))
        )
      ).lineageId;
    case "clip":
      return (
        await firstOf(
          testDb.select().from(schema.clips).where(eq(schema.clips.id, id))
        )
      ).lineageId;
    case "chapter":
      return (
        await firstOf(
          testDb
            .select()
            .from(schema.chapters)
            .where(eq(schema.chapters.id, id))
        )
      ).lineageId;
    case "learning-goal":
      return (
        await firstOf(
          testDb
            .select()
            .from(schema.learningGoals)
            .where(eq(schema.learningGoals.id, id))
        )
      ).lineageId;
    case "clip-mockup":
      return (
        await firstOf(
          testDb
            .select()
            .from(schema.clipMockups)
            .where(eq(schema.clipMockups.id, id))
        )
      ).lineageId;
    case "overlay":
    case "clip-web-link":
    case "posting-queue-entry":
    case "commit":
    case "course":
    case "pitch":
    case "diagram":
    case "diagram-component":
    case "clip-mockup-comment":
    case "planning-diagram":
    case "conflict":
    case "change-request":
      return id;
    case "thumbnail":
    case "video-file":
    case "learning-goal-dependency":
    case "diagram-layout":
    case "branch":
    case "branch-editor":
      throw new Error(
        `${kind} Edits are checked in cli-edit-log-coverage or branches-page`
      );
    case "course-member":
      return (
        await firstOf(
          testDb
            .select()
            .from(schema.courseMembers)
            .where(eq(schema.courseMembers.id, id))
        )
      ).userId;
  }
};

const editIds = async () =>
  new Set(
    (await testDb.select({ id: schema.edits.id }).from(schema.edits)).map(
      (row) => row.id
    )
  );

const editsMadeBy = async (argv: ReadonlyArray<string>) => {
  const before = await editIds();
  const result = await run(argv);
  const added = (await testDb.select().from(schema.edits)).filter(
    (edit) => !before.has(edit.id)
  );
  return { result, added };
};

const idOf = (stdout: string) => one<{ id: string }>(stdout).id;

const edits = (stdout: string) =>
  stdout
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => one<{ kind: string; action: string; at: string }>(line));

const write = async (
  argv: ReadonlyArray<string>,
  expected: { kind: Kind; action: Action; id?: string }
) => {
  const { result, added } = await editsMadeBy(argv);
  expect(result.stderr).toBe("");
  expect(result.exitCode).toBe(0);
  const id = expected.id ?? idOf(result.stdout);
  expect(added).toEqual([
    expect.objectContaining({
      userId: "user_matt_legacy",
      courseId: s.courseId,
      branch: "draft",
      entityKind: expected.kind,
      entityLineage: await lineageOf(expected.kind, id),
      action: expected.action,
      backfilled: false,
    }),
  ]);
  return id;
};

const seedClip = (videoId: string) =>
  Effect.gen(function* () {
    const clipOps = yield* ClipOperationsService;
    const [clip] = yield* clipOps.appendClips({
      videoId,
      insertionPoint: { type: "start" },
      clips: [{ inputVideo: "test.mp4", startTime: 0, endTime: 10 }],
    });
    if (clip === undefined) throw new Error("no clip appended");
    return clip.id;
  }).pipe(Effect.provide(seedLayer), Effect.runPromise);

describe("cvm edit-log: each Draft write records exactly one Edit", () => {
  it("records Section writes", async () => {
    const id = await write(
      ["section", "create", "--course", s.courseId, "--title", "Two"],
      { kind: "section", action: "create" }
    );
    await write(["section", "rename", "--title", "Renamed", id], {
      kind: "section",
      action: "update",
      id,
    });
    await write(["section", "move", "--before", s.draftSectionId, id], {
      kind: "section",
      action: "move",
      id,
    });
    await write(["section", "archive", id], {
      kind: "section",
      action: "archive",
      id,
    });
  });

  it("records Lesson writes", async () => {
    const id = await write(
      ["lesson", "create", "--section", s.draftSectionId, "--title", "Two"],
      { kind: "lesson", action: "create" }
    );
    await write(["lesson", "update", "--title", "Renamed", id], {
      kind: "lesson",
      action: "update",
      id,
    });
    await write(["lesson", "move", "--before", s.lessonId, id], {
      kind: "lesson",
      action: "move",
      id,
    });
    await write(["lesson", "archive", id], {
      kind: "lesson",
      action: "archive",
      id,
    });
    await write(["lesson", "unarchive", id], {
      kind: "lesson",
      action: "restore",
      id,
    });
  });

  it("records Video writes", async () => {
    const id = await write(
      ["video", "create", "--lesson", s.lessonId, "--name", "two.mp4"],
      { kind: "video", action: "create" }
    );
    await write(["video", "update", "--name", "renamed.mp4", id], {
      kind: "video",
      action: "update",
      id,
    });
    const otherLesson = idOf(
      (
        await run([
          "lesson",
          "create",
          "--section",
          s.draftSectionId,
          "--title",
          "Other",
        ])
      ).stdout
    );
    await write(["video", "move", "--lesson", otherLesson, id], {
      kind: "video",
      action: "move",
      id,
    });
    await write(["video", "archive", id], {
      kind: "video",
      action: "archive",
      id,
    });
    await write(["video", "unarchive", id], {
      kind: "video",
      action: "restore",
      id,
    });
  });

  it("records Clip writes", async () => {
    const first = await seedClip(s.lessonVideoId);
    const second = await seedClip(s.lessonVideoId);
    await write(["clip", "update", "--end", "9", first], {
      kind: "clip",
      action: "update",
      id: first,
    });
    await write(["clip", "move", "--before", second, first], {
      kind: "clip",
      action: "move",
      id: first,
    });
    await write(["clip", "delete", first], {
      kind: "clip",
      action: "archive",
      id: first,
    });
  });

  it("records Chapter writes, and links to Learning Goals", async () => {
    const first = await write(
      ["chapter", "add", "--video", s.lessonVideoId, "--title", "One"],
      { kind: "chapter", action: "create" }
    );
    const second = idOf(
      (
        await run([
          "chapter",
          "add",
          "--video",
          s.lessonVideoId,
          "--title",
          "Two",
        ])
      ).stdout
    );
    await write(["chapter", "update", "--title", "Renamed", first], {
      kind: "chapter",
      action: "update",
      id: first,
    });
    await write(["chapter", "move", "--before", first, second], {
      kind: "chapter",
      action: "move",
      id: second,
    });
    const goal = idOf(
      (
        await run([
          "learning-goal",
          "create",
          "--course",
          s.courseId,
          "--title",
          "Goal",
          "--lesson",
          s.lessonId,
        ])
      ).stdout
    );
    await write(["chapter", "link-goal", "--learning-goal", goal, first], {
      kind: "chapter",
      action: "update",
      id: first,
    });
    await write(["chapter", "unlink-goal", "--learning-goal", goal, first], {
      kind: "chapter",
      action: "update",
      id: first,
    });
    await write(["chapter", "delete", first], {
      kind: "chapter",
      action: "archive",
      id: first,
    });
  });

  it("records Learning Goal writes", async () => {
    const id = await write(
      ["learning-goal", "create", "--course", s.courseId, "--title", "One"],
      { kind: "learning-goal", action: "create" }
    );
    await write(["learning-goal", "update", "--title", "Renamed", id], {
      kind: "learning-goal",
      action: "update",
      id,
    });
    await write(["learning-goal", "set-lesson", "--lesson", s.lessonId, id], {
      kind: "learning-goal",
      action: "move",
      id,
    });
    const other = idOf(
      (
        await run([
          "learning-goal",
          "create",
          "--course",
          s.courseId,
          "--title",
          "Two",
          "--lesson",
          s.lessonId,
        ])
      ).stdout
    );
    await write(["learning-goal", "move", "--before", id, other], {
      kind: "learning-goal",
      action: "move",
      id: other,
    });
    await write(["learning-goal", "delete", id], {
      kind: "learning-goal",
      action: "archive",
      id,
    });
  });

  it("records Overlay writes, by the Overlay's id", async () => {
    const clip = await seedClip(s.lessonVideoId);
    const id = await write(
      [
        "overlay",
        "add",
        "--clip",
        clip,
        "--at",
        "2",
        "--duration",
        "5",
        "--title",
        "Title",
        "--description",
        "Description.",
      ],
      { kind: "overlay", action: "create" }
    );
    await write(["overlay", "update", "--duration", "8", id], {
      kind: "overlay",
      action: "update",
      id,
    });
    await write(["overlay", "delete", id], {
      kind: "overlay",
      action: "delete",
      id,
    });
  });

  it("records a Commit and a Revert, by the Commit's id", async () => {
    const commitEdits = await editsMadeBy([
      "course",
      "commit",
      "--message",
      "v1",
      s.courseId,
    ]);
    expect(commitEdits.result.exitCode).toBe(0);
    const commitId = idOf(commitEdits.result.stdout);
    expect(commitEdits.added).toEqual([
      expect.objectContaining({
        userId: "user_matt_legacy",
        courseId: s.courseId,
        entityKind: "commit",
        entityLineage: commitId,
        action: "commit",
        commitId,
      }),
    ]);

    await run(["lesson", "update", "--title", "Changed", s.lessonId]);
    const v2 = idOf(
      (await run(["course", "commit", "--message", "v2", s.courseId])).stdout
    );
    await landOnMain(testDb, s.courseId, v2);

    const revertEdits = await editsMadeBy(["commit", "revert", v2]);
    expect(revertEdits.result.exitCode, revertEdits.result.stderr).toBe(0);
    expect(revertEdits.added).toContainEqual(
      expect.objectContaining({
        entityKind: "commit",
        entityLineage: v2,
        action: "revert",
        courseId: s.courseId,
      })
    );
  });

  it("records nothing for a write that fails", async () => {
    const { result, added } = await editsMadeBy([
      "lesson",
      "update",
      "--expected-rev",
      "999",
      "--title",
      "Stale",
      s.lessonId,
    ]);
    expect(result.exitCode).toBe(8);
    expect(added).toEqual([]);

    const archived = await editsMadeBy([
      "lesson",
      "update",
      "--title",
      "Missing",
      "les_missing",
    ]);
    expect(archived.result.exitCode).toBe(2);
    expect(archived.added).toEqual([]);
  });
});

describe("cvm edit-log", () => {
  it("follows a Video's Lineage across a Commit", async () => {
    await run(["video", "update", "--name", "before.mp4", s.lessonVideoId]);
    await run(["course", "commit", "--message", "v1", s.courseId]);
    await run(["video", "update", "--name", "after.mp4", s.lessonVideoId]);

    const { stdout, exitCode } = await run([
      "edit-log",
      "--lineage",
      s.lessonVideoLineageId,
    ]);

    expect(exitCode).toBe(0);
    const [after, before] = edits(stdout);
    const [committed] = edits(
      (await run(["edit-log", "--action", "commit"])).stdout
    );
    expect([before?.action, after?.action]).toEqual(["update", "update"]);
    expect(before?.kind).toBe("video");
    expect(String(before?.at) < String(committed?.at)).toBe(true);
    expect(String(committed?.at) < String(after?.at)).toBe(true);
  });

  it("filters by Course, User, action and time", async () => {
    await run(["lesson", "update", "--title", "One", s.lessonId]);

    const all = ndjson(
      (await run(["edit-log", "--course", s.courseId])).stdout
    );
    expect(all).toEqual([
      expect.objectContaining({
        user: "matt/legacy",
        courseId: s.courseId,
        kind: "lesson",
        action: "update",
        backfilled: false,
      }),
    ]);
    expect(
      ndjson((await run(["edit-log", "--user", "matt/legacy"])).stdout)
    ).toHaveLength(1);
    expect(
      ndjson((await run(["edit-log", "--user", "nobody"])).stdout)
    ).toEqual([]);
    expect(
      ndjson((await run(["edit-log", "--action", "create"])).stdout)
    ).toEqual([]);
    expect(
      ndjson((await run(["edit-log", "--since", "2999-01-01"])).stdout)
    ).toEqual([]);
    expect(
      ndjson((await run(["edit-log", "--until", "2000-01-01"])).stdout)
    ).toEqual([]);
    expect((await run(["edit-log", "--since", "not a time"])).exitCode).toBe(3);
  });

  it("documents its filters in --help", async () => {
    const { stdout } = await run(["edit-log", "--help"]);
    for (const flag of [
      "--course",
      "--user",
      "--lineage",
      "--action",
      "--since",
      "--until",
    ]) {
      expect(stdout).toContain(flag);
    }
  });
});
