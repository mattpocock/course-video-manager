import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { toDate } from "@/packages/clock";
import {
  createTestDb,
  createUnreachableDb,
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

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
  run = makeRun(buildWriteLayer(testDb));
});

let s: IntegrationSeed;
const reseed = async () => {
  await truncateAllTables(testDb);
  s = await seedIntegration(testDb);
};

// Most of these tests only read, so a describe whose tests never write shares
// one seed (beforeAll(reseed)). A describe with any test that writes, or
// truncates, reseeds before each test (beforeEach(reseed)). Adding a write to
// a beforeAll describe leaks it into every test after it: switch the hook.

// ===========================================================================
// NDJSON serialization
// ===========================================================================

describe("output contract: NDJSON / single object / empty", () => {
  beforeEach(reseed);

  it("list emits one raw COMPACT object per line", async () => {
    const { stdout, stderr, exitCode } = await run(["course", "list"]);
    expect(exitCode).toBe(0);
    expect(stderr).toBe("");

    const lines = stdout.split("\n").filter((l) => l.length > 0);
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/\n/);
    expect(lines[0]).not.toMatch(/^\{\n/);
    const obj = JSON.parse(lines[0]!) as { id: string; name: string };
    expect(obj.id).toBe(s.courseAId);
    expect(obj.name).toBe("Alpha");
  });

  it("single get emits exactly one (pretty) object", async () => {
    const { stdout, stderr, exitCode } = await run([
      "course",
      "get",
      s.courseAId,
    ]);
    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toMatch(/\{\n {2}"/);
    const obj = JSON.parse(stdout) as { id: string };
    expect(obj.id).toBe(s.courseAId);
    expect(stdout.trim().split("\n").length).toBeGreaterThan(1);
  });

  it("course get is shallow: draft sections summary only (no deep clips)", async () => {
    const { stdout, exitCode } = await run(["course", "get", s.courseAId]);
    expect(exitCode).toBe(0);
    const obj = JSON.parse(stdout) as {
      id: string;
      draftVersionId: string;
      sections: Array<Record<string, unknown>>;
      versions?: unknown;
    };
    expect(obj.id).toBe(s.courseAId);
    expect(obj.draftVersionId).toBe(s.draftId);
    expect(obj).not.toHaveProperty("versions");
    expect(obj.sections.map((sec) => sec.id)).toEqual([s.draftSectionId]);
    expect(Object.keys(obj.sections[0]!).sort()).toEqual([
      "description",
      "id",
      "order",
      "path",
    ]);
    expect(obj.sections[0]).not.toHaveProperty("lessons");
  });

  it("empty list prints nothing and exits 0", async () => {
    await truncateAllTables(testDb);
    const { stdout, stderr, exitCode } = await run(["course", "list"]);
    expect(exitCode).toBe(0);
    expect(stdout).toBe("");
    expect(stderr).toBe("");
  });

  it("multi-id get emits NDJSON of found objects", async () => {
    const { stdout, stderr, exitCode } = await run([
      "video",
      "get",
      s.lessonVideoId,
      s.standaloneActiveId,
    ]);
    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    const rows = ndjson(stdout) as { id: string }[];
    expect(rows.map((r) => r.id).sort()).toEqual(
      [s.lessonVideoId, s.standaloneActiveId].sort()
    );
  });
});

// ===========================================================================
// Uniform `name` on list output
// ===========================================================================

describe("uniform display name on every list", () => {
  beforeAll(reseed);

  const nameOf = (stdout: string) =>
    (ndjson(stdout) as { id: string; name: string | null }[]).map((r) => [
      r.id,
      r.name,
    ]);

  // One test, four call sites: each noun's list wires withName itself, so a
  // noun that drops it is a real regression. The fallback chain (name, title,
  // path) is helpers.test.ts's job.
  it("section, lesson, video and pitch lists each carry a name", async () => {
    const cases: Array<[ReadonlyArray<string>, string, string]> = [
      [
        ["section", "list", "--course", s.courseAId],
        s.draftSectionId,
        "01-intro",
      ],
      [
        ["lesson", "list", "--section", s.draftSectionId],
        s.lessonId,
        "Welcome",
      ],
      [["video", "list"], s.standaloneActiveId, "standalone-active.mp4"],
      [["pitch", "list"], s.pitchActiveId, "Active pitch"],
    ];
    for (const [argv, id, name] of cases) {
      const { stdout, exitCode } = await run(argv);
      expect(exitCode).toBe(0);
      expect(nameOf(stdout)).toContainEqual([id, name]);
    }
  });
});

// ===========================================================================
// Error -> exit code mapping
// ===========================================================================

describe("error -> exit code mapping", () => {
  beforeAll(reseed);

  it("NotFoundError => exit 2 with _tag on stderr, stdout pure", async () => {
    const { stdout, stderr, exitCode } = await run([
      "course",
      "get",
      "does-not-exist",
    ]);
    expect(exitCode).toBe(2);
    expect(stdout).toBe("");
    const err = JSON.parse(stderr.trim()) as {
      _tag: string;
      entity: string;
      id: string;
    };
    expect(err._tag).toBe("NotFoundError");
    expect(err.entity).toBe("course");
    expect(err.id).toBe("does-not-exist");
  });

  it("domain-level parse error (bad --depth) => exit 3 ParseError", async () => {
    const { stdout, stderr, exitCode } = await run([
      "section",
      "tree",
      "--depth",
      "not-a-number",
      s.draftSectionId,
    ]);
    expect(exitCode).toBe(3);
    expect(stdout).toBe("");
    const err = JSON.parse(stderr.trim()) as { _tag: string };
    expect(err._tag).toBe("ParseError");
  });

  it("CLI validation error (missing required flag) => exit 3 ParseError", async () => {
    const { exitCode, stdout, stderr } = await run(["commit", "list"]);
    expect(exitCode).toBe(3);
    expect(stdout).toBe("");
    const err = JSON.parse(stderr.trim()) as { _tag: string };
    expect(err._tag).toBe("ParseError");
  });

  it("misordered flag => STDERR is exactly one parseable JSON object (no framework prose leak)", async () => {
    const { stdout, stderr, exitCode } = await run([
      "course",
      "tree",
      s.courseAId,
      "--depth",
      "2",
    ]);
    expect(exitCode).toBe(3);
    expect(stdout).toBe("");
    const lines = stderr.split("\n").filter((l) => l.length > 0);
    expect(lines).toHaveLength(1);
    const err = JSON.parse(lines[0]!) as { _tag: string };
    expect(err._tag).toBe("ParseError");
  });

  it("db/internal failure => exit 4 DatabaseError", async () => {
    const brokenRun = makeRun(buildWriteLayer(createUnreachableDb()));
    const { stdout, stderr, exitCode } = await brokenRun(["course", "list"]);
    expect(exitCode).toBe(4);
    expect(stdout).toBe("");
    const err = JSON.parse(stderr.trim()) as { _tag: string };
    expect(err._tag).toBe("DatabaseError");
  });
});

// ===========================================================================
// Multi-id get partial failure
// ===========================================================================

describe("multi-id get partial failure", () => {
  beforeAll(reseed);

  it("emits found on stdout, missing ids on stderr, exit 2", async () => {
    const { stdout, stderr, exitCode } = await run([
      "video",
      "get",
      s.lessonVideoId,
      "missing-1",
      "missing-2",
    ]);
    expect(exitCode).toBe(2);

    const rows = ndjson(stdout) as { id: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(s.lessonVideoId);

    const err = JSON.parse(stderr.trim()) as {
      _tag: string;
      entity: string;
      ids: string[];
    };
    expect(err._tag).toBe("NotFoundError");
    expect(err.entity).toBe("video");
    expect(err.ids.sort()).toEqual(["missing-1", "missing-2"]);
  });
});

// ===========================================================================
// Archived filtering
// ===========================================================================

describe("archived filtering", () => {
  beforeAll(reseed);

  it("course list defaults to ACTIVE only", async () => {
    const rows = ndjson((await run(["course", "list"])).stdout) as {
      id: string;
    }[];
    expect(rows.map((r) => r.id)).toEqual([s.courseAId]);
  });

  it("course list --archived reveals archived courses", async () => {
    const rows = ndjson(
      (await run(["course", "list", "--archived"])).stdout
    ) as { id: string; archived: boolean }[];
    expect(rows.map((r) => r.id)).toEqual([s.courseBArchivedId]);
    expect(rows[0]!.archived).toBe(true);
  });

  it("video list defaults to ACTIVE standalone only", async () => {
    const rows = ndjson((await run(["video", "list"])).stdout) as {
      id: string;
    }[];
    expect(rows.map((r) => r.id)).toEqual([s.standaloneActiveId]);
  });

  it("video list --archived reveals archived standalone videos", async () => {
    const rows = ndjson(
      (await run(["video", "list", "--archived"])).stdout
    ) as { id: string }[];
    expect(rows.map((r) => r.id)).toEqual([s.standaloneArchivedId]);
  });

  it("beat list NEVER shows archived (no flag, always hidden)", async () => {
    const rows = ndjson(
      (await run(["beat", "list", "--full", "--video", s.lessonVideoId])).stdout
    ) as { title: string; archived: boolean }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.title).toBe("Active beat");
    expect(rows.every((r) => r.archived === false)).toBe(true);
  });

  it("beat list --section returns its active beats as the existing NDJSON rows", async () => {
    const { stdout, stderr, exitCode } = await run([
      "beat",
      "list",
      "--full",
      "--section",
      s.draftSectionId,
    ]);

    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(ndjson(stdout)).toMatchObject([
      { videoId: s.lessonVideoId, title: "Active beat", archived: false },
    ]);
  });

  it("beat list --lesson returns its active beats as the existing NDJSON rows", async () => {
    const { stdout, stderr, exitCode } = await run([
      "beat",
      "list",
      "--full",
      "--lesson",
      s.lessonId,
    ]);

    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(ndjson(stdout)).toMatchObject([
      { videoId: s.lessonVideoId, title: "Active beat", archived: false },
    ]);
  });

  it("beat list rejects archived section and lesson scopes as not found", async () => {
    const archivedSection = await run([
      "beat",
      "list",
      "--full",
      "--section",
      s.archivedSectionId,
    ]);
    const archivedLesson = await run([
      "beat",
      "list",
      "--full",
      "--lesson",
      s.archivedLessonId,
    ]);

    expect(archivedSection.exitCode).toBe(2);
    expect(JSON.parse(archivedSection.stderr)).toMatchObject({
      _tag: "NotFoundError",
      entity: "section",
    });
    expect(archivedLesson.exitCode).toBe(2);
    expect(JSON.parse(archivedLesson.stderr)).toMatchObject({
      _tag: "NotFoundError",
      entity: "lesson",
    });
  });

  it("beat list requires exactly one hierarchy scope", async () => {
    const { stdout, stderr, exitCode } = await run(["beat", "list"]);

    expect(exitCode).toBe(3);
    expect(stdout).toBe("");
    expect(JSON.parse(stderr)).toMatchObject({ _tag: "ParseError" });
  });

  // Clip's own archived-visibility/restore cases (get --archived, list
  // --archived) live in cli-clip-archived-view.test.ts, split out per the
  // per-file token budget.

  it("pitch get on an archived pitch id => NotFoundError, exit 2", async () => {
    const { stdout, stderr, exitCode } = await run([
      "pitch",
      "get",
      s.pitchArchivedId,
    ]);
    expect(exitCode).toBe(2);
    expect(stdout).toBe("");
    const err = JSON.parse(stderr.trim()) as { _tag: string; entity: string };
    expect(err._tag).toBe("NotFoundError");
    expect(err.entity).toBe("pitch");
  });

  it("lesson get on an archived lesson id => NotFoundError, exit 2", async () => {
    const { stdout, stderr, exitCode } = await run([
      "lesson",
      "get",
      s.archivedLessonId,
    ]);
    expect(exitCode).toBe(2);
    expect(stdout).toBe("");
    const err = JSON.parse(stderr.trim()) as { _tag: string; entity: string };
    expect(err._tag).toBe("NotFoundError");
    expect(err.entity).toBe("lesson");
  });

  it("lesson tree on an archived lesson id => NotFoundError, exit 2", async () => {
    const { stdout, stderr, exitCode } = await run([
      "lesson",
      "tree",
      s.archivedLessonId,
    ]);
    expect(exitCode).toBe(2);
    expect(stdout).toBe("");
    const err = JSON.parse(stderr.trim()) as { _tag: string };
    expect(err._tag).toBe("NotFoundError");
  });

  it("lesson tree excludes archived lesson-bound videos", async () => {
    const { stdout, exitCode } = await run([
      "lesson",
      "tree",
      "--depth",
      "all",
      s.lessonId,
    ]);
    expect(exitCode).toBe(0);
    const tree = JSON.parse(stdout) as { children: { id: string }[] };
    const videoIds = tree.children.map((c) => c.id);
    expect(videoIds).toContain(s.lessonVideoId);
    expect(videoIds).not.toContain(s.archivedLessonVideoId);
  });

  it("section get on an archived section id => NotFoundError, exit 2", async () => {
    const { stdout, stderr, exitCode } = await run([
      "section",
      "get",
      s.archivedSectionId,
    ]);
    expect(exitCode).toBe(2);
    expect(stdout).toBe("");
    const err = JSON.parse(stderr.trim()) as { _tag: string; entity: string };
    expect(err._tag).toBe("NotFoundError");
    expect(err.entity).toBe("section");
  });

  it("section tree on an archived section id => NotFoundError, exit 2", async () => {
    const { stdout, stderr, exitCode } = await run([
      "section",
      "tree",
      s.archivedSectionId,
    ]);
    expect(exitCode).toBe(2);
    expect(stdout).toBe("");
    const err = JSON.parse(stderr.trim()) as { _tag: string };
    expect(err._tag).toBe("NotFoundError");
  });

  it("course tree excludes archived lesson-bound videos", async () => {
    const { stdout, exitCode } = await run([
      "course",
      "tree",
      "--depth",
      "all",
      s.courseAId,
    ]);
    expect(exitCode).toBe(0);
    const tree = JSON.parse(stdout);
    const ids: string[] = [];
    const walk = (n: any) => {
      ids.push(n.id);
      (n.children ?? []).forEach(walk);
    };
    walk(tree);
    expect(ids).toContain(s.lessonVideoId);
    expect(ids).not.toContain(s.archivedLessonVideoId);
  });
});

// ===========================================================================
// The Draft by default (--commit omitted)
// ===========================================================================

describe("Draft-or-Commit resolution defaults to the Draft", () => {
  beforeAll(reseed);

  it("section list --course resolves the Draft", async () => {
    const rows = ndjson(
      (await run(["section", "list", "--course", s.courseAId])).stdout
    ) as { id: string; name: string }[];
    expect(rows.map((r) => r.id)).toEqual([s.draftSectionId]);
    expect(rows[0]!.name).toBe("01-intro");
  });

  it("section list --commit pins the published Commit", async () => {
    const rows = ndjson(
      (await run(["section", "list", "--commit", s.publishedCommitId])).stdout
    ) as { id: string; name: string }[];
    expect(rows.map((r) => r.id)).toEqual([s.oldSectionId]);
    expect(rows[0]!.name).toBe("00-old");
  });

  it("refuses the retired --course-version spelling (exit 3)", async () => {
    const { exitCode, stdout, stderr } = await run([
      "section",
      "list",
      "--course-version",
      s.publishedCommitId,
    ]);
    expect(exitCode).toBe(3);
    expect(stdout).toBe("");
    expect(stderr).toContain("unknown argument: '--course-version'");
  });
});

describe("Draft-or-Commit resolution finds the Draft by its state", () => {
  beforeEach(reseed);

  it("section list --course resolves the Draft under a newer Commit", async () => {
    await testDb
      .update(schema.commits)
      .set({ createdAt: toDate("2030-01-01T00:00:00Z") })
      .where(eq(schema.commits.id, s.publishedCommitId));

    const { stdout } = await run(["section", "list", "--course", s.courseAId]);
    expect(stdout).toContain(s.draftSectionId);
    expect(stdout).not.toContain(s.oldSectionId);
  });
});

// ===========================================================================
// tree: shape + depth
// ===========================================================================

describe("tree skeleton + depth", () => {
  beforeAll(reseed);

  const kindsAtDepth = (node: any): Set<string> => {
    const kinds = new Set<string>();
    const walk = (n: any) => {
      kinds.add(n.kind);
      (n.children ?? []).forEach(walk);
    };
    walk(node);
    return kinds;
  };

  it("default depth 1 = entity + direct children only", async () => {
    const { stdout, exitCode } = await run(["course", "tree", s.courseAId]);
    expect(exitCode).toBe(0);
    const tree = JSON.parse(stdout);
    expect(Object.keys(tree).sort()).toEqual([
      "children",
      "id",
      "kind",
      "name",
    ]);
    expect(tree.kind).toBe("course");
    expect(tree.id).toBe(s.courseAId);
    expect(tree.children.map((c: any) => c.kind)).toEqual(["section"]);
    expect(tree.children[0].id).toBe(s.draftSectionId);
    expect(tree.children[0].children).toEqual([]);
  });

  it("--depth 2 expands one more level (adds lessons)", async () => {
    const { stdout } = await run([
      "course",
      "tree",
      "--depth",
      "2",
      s.courseAId,
    ]);
    const tree = JSON.parse(stdout);
    const lessons = tree.children[0].children;
    expect(lessons.map((l: any) => l.kind)).toEqual(["lesson"]);
    expect(lessons[0].id).toBe(s.lessonId);
    expect(lessons[0].children).toEqual([]);
    expect(kindsAtDepth(tree).has("video")).toBe(false);
  });

  it("--depth all expands the full subtree", async () => {
    const { stdout } = await run([
      "course",
      "tree",
      "--depth",
      "all",
      s.courseAId,
    ]);
    const tree = JSON.parse(stdout);
    const kinds = kindsAtDepth(tree);
    expect(kinds.has("section")).toBe(true);
    expect(kinds.has("lesson")).toBe(true);
    expect(kinds.has("video")).toBe(true);
    const videoNode = tree.children[0].children[0].children[0];
    expect(videoNode.kind).toBe("video");
    expect(videoNode.id).toBe(s.lessonVideoId);
  });
});

// ===========================================================================
// Embedded course `memory`: stripped by default from get's parent context
// ===========================================================================

describe("embedded course memory is stripped by default", () => {
  beforeEach(reseed);

  beforeEach(async () => {
    await testDb
      .update(schema.courses)
      .set({ memory: "STYLE GUIDE: don't use em-dashes." })
      .where(eq(schema.courses.id, s.courseAId));
  });

  it("section get strips repo.memory by default, keeps it with --full", async () => {
    const stripped = JSON.parse(
      (await run(["section", "get", s.draftSectionId])).stdout
    );
    expect(stripped.commit.repo.memory).toBeUndefined();
    expect(stripped.commit.repo.id).toBe(s.courseAId);

    const full = JSON.parse(
      (await run(["section", "get", "--full", s.draftSectionId])).stdout
    );
    expect(full.commit.repo.memory).toBe("STYLE GUIDE: don't use em-dashes.");
  });

  it("lesson get strips repo.memory by default, keeps it with --full", async () => {
    const stripped = JSON.parse(
      (await run(["lesson", "get", s.lessonId])).stdout
    );
    expect(stripped.section.commit.repo.memory).toBeUndefined();

    const full = JSON.parse(
      (await run(["lesson", "get", "--full", s.lessonId])).stdout
    );
    expect(full.section.commit.repo.memory).toBe(
      "STYLE GUIDE: don't use em-dashes."
    );
  });

  it("video get strips repo.memory by default, keeps it with --full", async () => {
    const stripped = JSON.parse(
      (await run(["video", "get", s.lessonVideoId])).stdout
    );
    expect(stripped.lesson.section.commit.repo.memory).toBeUndefined();

    const full = JSON.parse(
      (await run(["video", "get", "--full", s.lessonVideoId])).stdout
    );
    expect(full.lesson.section.commit.repo.memory).toBe(
      "STYLE GUIDE: don't use em-dashes."
    );
  });

  // On a filmed Video the Clips ran to ~350KB (overlays, words, search
  // vectors) and broke `jq`; `clip list --video` is their read.
  it("video get carries no Clips, only a clipCount", async () => {
    const video = JSON.parse(
      (await run(["video", "get", s.lessonVideoId])).stdout
    );
    expect(video).not.toHaveProperty("clips");
    expect(video.clipCount).toBe(2);
    expect(video.id).toBe(s.lessonVideoId);
  });

  it("cvm course get is the direct, unaffected way to read memory", async () => {
    const course = JSON.parse(
      (await run(["course", "get", s.courseAId])).stdout
    );
    expect(course.memory).toBe("STYLE GUIDE: don't use em-dashes.");
  });
});

// ===========================================================================
// Compact-by-default list projections (--full opts into the complete row)
// ===========================================================================

describe("compact list projections default on, --full opts out", () => {
  beforeEach(reseed);

  it("section list defaults to { id, lineageId, name } (order omitted — the stream is already ordered)", async () => {
    const rows = ndjson(
      (await run(["section", "list", "--course", s.courseAId])).stdout
    ) as Record<string, unknown>[];
    expect(Object.keys(rows[0]!).sort()).toEqual(["id", "lineageId", "name"]);

    const full = ndjson(
      (await run(["section", "list", "--full", "--course", s.courseAId])).stdout
    ) as Record<string, unknown>[];
    expect(full[0]).toHaveProperty("order");
    expect(full[0]).toHaveProperty("description");
    expect(full[0]).toHaveProperty("commitId");
  });

  it("learning-goal list defaults to { id, priority, title, lessonId, sectionId, beatIds } (order omitted)", async () => {
    const created = JSON.parse(
      (
        await run([
          "learning-goal",
          "create",
          "--course",
          s.courseAId,
          "--title",
          "Understand generics",
          "--description",
          "A long free-text statement of the desired outcome.",
        ])
      ).stdout
    );

    const rows = ndjson(
      (await run(["learning-goal", "list", "--course", s.courseAId])).stdout
    ) as Record<string, unknown>[];
    const row = rows.find((r) => r.id === created.id)!;
    expect(Object.keys(row).sort()).toEqual([
      "beatIds",
      "id",
      "lessonId",
      "priority",
      "sectionId",
      "title",
    ]);

    const full = ndjson(
      (await run(["learning-goal", "list", "--full", "--course", s.courseAId]))
        .stdout
    ) as Record<string, unknown>[];
    const fullRow = full.find((r) => r.id === created.id)!;
    expect(fullRow).toHaveProperty("order");
    expect(fullRow).toHaveProperty("description");
    expect(fullRow).toHaveProperty("commitId");
  });

  it("beat list defaults to { id, kind, title, learningGoalIds } (order omitted)", async () => {
    const rows = ndjson(
      (await run(["beat", "list", "--video", s.lessonVideoId])).stdout
    ) as Record<string, unknown>[];
    expect(Object.keys(rows[0]!).sort()).toEqual([
      "id",
      "kind",
      "learningGoalIds",
      "title",
    ]);

    const full = ndjson(
      (await run(["beat", "list", "--full", "--video", s.lessonVideoId])).stdout
    ) as Record<string, unknown>[];
    expect(full[0]).toHaveProperty("order");
    expect(full[0]).toHaveProperty("description");
    expect(full[0]).toHaveProperty("videoId");
  });
});
