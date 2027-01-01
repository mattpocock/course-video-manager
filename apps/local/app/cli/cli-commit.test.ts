import { describe, it, expect, beforeAll } from "vitest";
import { Effect } from "effect";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { CliBranch } from "./branch-flag";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import {
  buildWriteLayer,
  makeRun,
  ndjson,
  type RunResult,
} from "./cli-write-test-harness";
import {
  seedIntegration,
  type IntegrationSeed,
} from "./cli-integration-test-harness";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;
let s: IntegrationSeed;
let layer: ReturnType<typeof buildWriteLayer>;

const call = <A, E>(f: (svc: CommitOperationsService) => Effect.Effect<A, E>) =>
  Effect.runPromise(
    Effect.flatMap(CommitOperationsService, f).pipe(
      Effect.locally(CliBranch, { name: "draft", echoes: [] }),
      Effect.provide(layer)
    )
  );

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  layer = buildWriteLayer(testDb);
  run = makeRun(layer);
  await truncateAllTables(testDb);
  s = await seedIntegration(testDb);
});

describe("cvm commit list", () => {
  it("lists the Course's Commits with their Publish Status, without its Draft, marking the head", async () => {
    const { stdout, stderr, exitCode } = await run([
      "commit",
      "list",
      "--course",
      s.courseAId,
    ]);

    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(ndjson(stdout)).toEqual([
      {
        id: s.publishedCommitId,
        shortId: s.publishedCommitId.slice(0, 7),
        courseId: s.courseAId,
        message: "v1.0.0\n\nfirst publish",
        publishStatus: "landed",
        createdAt: "2020-01-01T00:00:00.000Z",
        madeBy: "matt",
        madeByBackfilled: true,
        parents: [],
        isHead: true,
      },
    ]);
  });

  it("needs --course (exit 3)", async () => {
    const { exitCode, stderr } = await run(["commit", "list"]);

    expect(exitCode).toBe(3);
    expect(JSON.parse(stderr.trim())).toMatchObject({ _tag: "ParseError" });
  });
});

describe("cvm commit get", () => {
  it("prints one Commit with its Publish Status, its User and Sections", async () => {
    const { stdout, stderr, exitCode } = await run([
      "commit",
      "get",
      s.publishedCommitId,
    ]);

    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toMatchObject({
      id: s.publishedCommitId,
      courseId: s.courseAId,
      message: "v1.0.0\n\nfirst publish",
      publishStatus: "landed",
      madeBy: "matt",
      madeByBackfilled: true,
      sections: [{ path: "00-old" }],
    });
    expect(JSON.parse(stdout)).not.toHaveProperty("commitState");
  });

  it("does not find the Draft: it is not a Commit (exit 2)", async () => {
    const { stdout, stderr, exitCode } = await run([
      "commit",
      "get",
      s.draftId,
    ]);

    expect(exitCode).toBe(2);
    expect(stdout).toBe("");
    expect(JSON.parse(stderr.trim())).toMatchObject({
      _tag: "NotFoundError",
      entity: "commit",
      id: s.draftId,
    });
  });
});

describe("cvm version is gone", () => {
  it("is refused with exit 3, pointing at cvm commit", async () => {
    const { stdout, stderr, exitCode } = await run([
      "version",
      "list",
      "--course",
      s.courseAId,
    ]);

    expect(exitCode).toBe(3);
    expect(stdout).toBe("");
    expect(stderr).toContain("cvm commit list");
  });
});

describe("the /rpc/commit routes", () => {
  it("read the Draft", async () => {
    const draft = await call((svc) => svc.getDraft(s.courseAId));

    expect(draft?.id).toBe(s.draftId);
  });

  it("read one Commit by id, and not the Draft", async () => {
    const commit = await call((svc) => svc.getCommitById(s.publishedCommitId));
    const draftError = await call((svc) =>
      Effect.flip(svc.getCommitById(s.draftId))
    );

    expect(commit.name).toBe("v1.0.0");
    expect(draftError._tag).toBe("NotFoundError");
  });

  it("read the Draft and the Commits together, and one by id", async () => {
    const rows = await call((svc) => svc.getDraftAndCommits(s.courseAId));
    const draft = await call((svc) => svc.getDraftOrCommitById(s.draftId));

    expect(rows.map((r) => r.id)).toEqual(
      expect.arrayContaining([s.draftId, s.publishedCommitId])
    );
    expect(draft.id).toBe(s.draftId);
  });

  it("find no Draft successor for a Commit's row the Draft never carried", async () => {
    const successor = await call((svc) =>
      svc.findDraftSuccessor("section", s.oldSectionId)
    );

    expect(successor).toBeNull();
  });
});
