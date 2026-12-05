import { describe, it, expect, beforeAll } from "vitest";
import { Effect } from "effect";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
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
    Effect.flatMap(CommitOperationsService, f).pipe(Effect.provide(layer))
  );

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  layer = buildWriteLayer(testDb);
  run = makeRun(layer);
  await truncateAllTables(testDb);
  s = await seedIntegration(testDb);
});

describe("cvm commit list", () => {
  it("lists the Course's Commits, without its Draft, marking the head", async () => {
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
        id: s.publishedVersionId,
        courseId: s.courseAId,
        name: "v1.0.0",
        description: "first publish",
        commitState: "published",
        createdAt: "2020-01-01T00:00:00.000Z",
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
  it("prints one Commit with its Sections", async () => {
    const { stdout, stderr, exitCode } = await run([
      "commit",
      "get",
      s.publishedVersionId,
    ]);

    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toMatchObject({
      id: s.publishedVersionId,
      courseId: s.courseAId,
      name: "v1.0.0",
      commitState: "published",
      sections: [{ path: "00-old" }],
    });
  });

  it("does not find the Draft: it is not a Commit (exit 2)", async () => {
    const { stdout, stderr, exitCode } = await run([
      "commit",
      "get",
      s.draftVersionId,
    ]);

    expect(exitCode).toBe(2);
    expect(stdout).toBe("");
    expect(JSON.parse(stderr.trim())).toMatchObject({
      _tag: "NotFoundError",
      entity: "commit",
      id: s.draftVersionId,
    });
  });
});

describe("cvm version, beside it", () => {
  it("still lists every row, the Draft included", async () => {
    const { stdout, exitCode } = await run([
      "version",
      "list",
      "--course",
      s.courseAId,
    ]);

    expect(exitCode).toBe(0);
    expect(ndjson(stdout)).toMatchObject([
      { id: s.draftVersionId },
      { id: s.publishedVersionId },
    ]);
  });
});

describe("the /rpc/commit routes", () => {
  it("read the Draft", async () => {
    const draft = await call((svc) => svc.getDraft(s.courseAId));

    expect(draft?.id).toBe(s.draftVersionId);
  });

  it("read the Main Branch: its Draft and its head Commit", async () => {
    const branch = await call((svc) => svc.getMainBranch(s.courseAId));

    expect(branch).toMatchObject({
      name: "main",
      draft: { id: s.draftVersionId },
      head: { id: s.publishedVersionId },
    });
  });

  it("read one Commit by id, and not the Draft", async () => {
    const commit = await call((svc) => svc.getCommitById(s.publishedVersionId));
    const draftError = await call((svc) =>
      Effect.flip(svc.getCommitById(s.draftVersionId))
    );

    expect(commit.name).toBe("v1.0.0");
    expect(draftError._tag).toBe("NotFoundError");
  });

  it("find the Draft's successor as the version route does", async () => {
    const viaCommit = await call((svc) =>
      svc.findDraftSuccessor("section", s.oldSectionId)
    );
    const viaVersion = await call((svc) =>
      svc.findVersionSuccessor("section", s.oldSectionId)
    );

    expect(viaCommit).toEqual(viaVersion);
  });
});
