import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import * as schema from "@/db/schema";
import {
  buildWriteLayer,
  makeRun,
  ndjson,
  one,
  seedWrite,
  type RunResult,
  type WriteSeed,
} from "./cli-write-test-harness";

let testDb: TestDb;
let run: (argv: ReadonlyArray<string>) => Promise<RunResult>;

beforeAll(async () => {
  const result = await createTestDb();
  testDb = result.testDb;
  run = makeRun(buildWriteLayer(testDb));
});

let s: WriteSeed;
beforeEach(async () => {
  await truncateAllTables(testDb);
  s = await seedWrite(testDb);
});

interface Entry {
  id: string;
  title: string;
  priority: number;
  sectionId: string | null;
}
interface Deps {
  id: string;
  dependencies: Entry[];
  dependents: Entry[];
}
interface Failure {
  _tag: string;
  message: string;
}

const create = async (title: string) =>
  one<{ id: string }>(
    (
      await run([
        "learning-goal",
        "create",
        "--course",
        s.courseId,
        "--lesson",
        s.lessonId,
        "--title",
        title,
      ])
    ).stdout
  ).id;

const depend = (id: string, on: string) =>
  run(["learning-goal", "depend", "--on", on, id]);

const titles = (entries: readonly Entry[]) => entries.map((e) => e.title);

const inserted = async <T>(rows: Promise<T[]>): Promise<T> => {
  const [row] = await rows;
  if (row === undefined) throw new Error("Nothing was inserted");
  return row;
};

const seedCommitGoals = async (
  dependentTitle: string,
  prerequisiteTitle: string
) => {
  const course = await inserted(
    testDb
      .insert(schema.courses)
      .values({ name: "Shipped", slug: "shipped" })
      .returning()
  );
  const draft = await inserted(
    testDb
      .insert(schema.commits)
      .values({ repoId: course.id, name: "" })
      .returning()
  );
  const version = await inserted(
    testDb
      .insert(schema.commits)
      .values({
        repoId: course.id,
        name: "v1",
        commitState: "committed",
        branchId: draft.branchId,
      })
      .returning()
  );
  const section = await inserted(
    testDb
      .insert(schema.sections)
      .values({ commitId: version.id, title: "01-intro", order: 1 })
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
  return {
    dependent: await goal(dependentTitle, 1),
    prerequisite: await goal(prerequisiteTitle, 2),
  };
};

describe("learning-goal depend / undepend / deps", () => {
  it("depend adds a dependency and echoes the dependent's deps", async () => {
    const a = await create("A");
    const b = await create("B");

    const { stdout, stderr, exitCode } = await depend(b, a);

    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toMatch(/^\{\n/);
    expect(one<Deps>(stdout)).toEqual({
      id: b,
      dependencies: [
        { id: a, title: "A", priority: 2, sectionId: s.draftSectionId },
      ],
      dependents: [],
    });
  });

  it("deps lists a goal's dependencies and dependents", async () => {
    const a = await create("A");
    const b = await create("B");
    const c = await create("C");
    await depend(b, a);
    await depend(c, b);

    const { stdout, exitCode } = await run(["learning-goal", "deps", b]);

    expect(exitCode).toBe(0);
    const deps = one<Deps>(stdout);
    expect(deps.id).toBe(b);
    expect(titles(deps.dependencies)).toEqual(["A"]);
    expect(titles(deps.dependents)).toEqual(["C"]);
  });

  it("depend twice, or undepend what isn't there, succeeds and changes nothing", async () => {
    const a = await create("A");
    const b = await create("B");
    await depend(b, a);

    const again = await depend(b, a);
    expect(again.exitCode).toBe(0);
    expect(titles(one<Deps>(again.stdout).dependencies)).toEqual(["A"]);

    const removed = await run(["learning-goal", "undepend", "--on", a, b]);
    expect(removed.exitCode).toBe(0);
    expect(one<Deps>(removed.stdout).dependencies).toEqual([]);
    const removedAgain = await run(["learning-goal", "undepend", "--on", a, b]);
    expect(removedAgain.exitCode).toBe(0);
    expect(one<Deps>(removedAgain.stdout).dependencies).toEqual([]);
  });

  it("a loop is refused with its own tag, exit 9, the loop named", async () => {
    const a = await create("A");
    const b = await create("B");
    const c = await create("C");
    await depend(b, a);
    await depend(c, b);

    const { stdout, stderr, exitCode } = await depend(a, c);

    expect(exitCode).toBe(9);
    expect(stdout).toBe("");
    const failure = one<Failure & { loop: string[] }>(stderr.trim());
    expect(failure._tag).toBe("LearningGoalDependencyLoopError");
    expect(failure.loop).toEqual([c, a, b, c]);
    expect(failure.message).toContain(`${c} -> ${a} -> ${b} -> ${c}`);
  });

  it("a self-dependency is invalid input, exit 3", async () => {
    const a = await create("A");

    const { stderr, exitCode } = await depend(a, a);

    expect(exitCode).toBe(3);
    const failure = one<Failure>(stderr.trim());
    expect(failure._tag).toBe("LearningGoalSelfDependencyError");
    expect(failure.message).toContain("cannot depend on itself");
  });

  it("an archived goal is refused, exit 3", async () => {
    const a = await create("A");
    const b = await create("B");
    await run(["learning-goal", "delete", a]);

    const { stderr, exitCode } = await depend(b, a);

    expect(exitCode).toBe(3);
    expect(one<Failure>(stderr.trim())._tag).toBe("LearningGoalArchivedError");
  });

  it("goals in different Drafts or Commits are refused, exit 3", async () => {
    const a = await create("A");
    const committed = await seedCommitGoals("X", "Y");

    const { stderr, exitCode } = await depend(a, committed.prerequisite);

    expect(exitCode).toBe(3);
    expect(one<Failure>(stderr.trim())._tag).toBe(
      "LearningGoalDependencyCrossVersionError"
    );
  });

  it("writes to a Commit's goals are refused by the Draft guard; deps still reads them", async () => {
    const { dependent: y, prerequisite: x } = await seedCommitGoals("Y", "X");

    const add = await depend(y, x);
    const remove = await run(["learning-goal", "undepend", "--on", x, y]);

    expect(add.exitCode).toBe(3);
    expect(one<Failure>(add.stderr.trim())._tag).toBe("NotDraftError");
    expect(remove.exitCode).toBe(3);
    const read = await run(["learning-goal", "deps", y]);
    expect(read.exitCode).toBe(0);
    expect(one<Deps>(read.stdout)).toEqual({
      id: y,
      dependencies: [],
      dependents: [],
    });
  });

  it("an unknown goal is not found, exit 2", async () => {
    const a = await create("A");

    for (const argv of [
      ["learning-goal", "deps", "lg_missing"],
      ["learning-goal", "depend", "--on", "lg_missing", a],
      ["learning-goal", "undepend", "--on", a, "lg_missing"],
    ]) {
      const { stdout, stderr, exitCode } = await run(argv);
      expect(exitCode).toBe(2);
      expect(stdout).toBe("");
      expect(one<{ _tag: string }>(stderr.trim())._tag).toBe("NotFoundError");
    }
  });

  it("depend without --on is invalid input, exit 3", async () => {
    const a = await create("A");

    const { exitCode } = await run(["learning-goal", "depend", a]);

    expect(exitCode).toBe(3);
  });

  it("an archived goal's dependencies are hidden until it's restored", async () => {
    const a = await create("A");
    const b = await create("B");
    await depend(b, a);

    await run(["learning-goal", "delete", a]);

    const deps = one<Deps>((await run(["learning-goal", "deps", b])).stdout);
    expect(deps.dependencies).toEqual([]);
  });
});

describe("learning-goal get", () => {
  it("includes the ids of the live goals it depends on", async () => {
    const a = await create("A");
    const b = await create("B");
    const c = await create("C");
    await depend(c, a);
    await depend(c, b);
    await run(["learning-goal", "delete", b]);

    const goal = one<{ id: string; dependencies: string[] }>(
      (await run(["learning-goal", "get", c])).stdout
    );

    expect(goal.dependencies).toEqual([a]);
  });

  it("includes them on every line of a multi-id get", async () => {
    const a = await create("A");
    const b = await create("B");
    await depend(b, a);

    const rows = ndjson((await run(["learning-goal", "get", a, b])).stdout);

    expect(rows).toMatchObject([
      { id: a, dependencies: [] },
      { id: b, dependencies: [a] },
    ]);
  });
});

describe("course graph", () => {
  const courseId = async () => {
    const [course] = ndjson((await run(["course", "list"])).stdout);
    if (
      typeof course !== "object" ||
      course === null ||
      !("id" in course) ||
      typeof course.id !== "string"
    ) {
      throw new Error("No course listed");
    }
    return course.id;
  };

  it("prints the Draft's live goals and dependencies as one object", async () => {
    const a = await create("A");
    const b = await create("B");
    const gone = await create("Gone");
    await depend(b, a);
    await depend(gone, b);
    await run(["learning-goal", "delete", gone]);
    const id = await courseId();

    const { stdout, stderr, exitCode } = await run(["course", "graph", id]);

    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toMatch(/^\{\n/);
    expect(one(stdout)).toEqual({
      courseId: id,
      lessons: [
        {
          id: s.lessonId,
          title: "Welcome",
          sectionId: s.draftSectionId,
          order: 1,
        },
      ],
      goals: [
        {
          id: a,
          title: "A",
          priority: 2,
          lessonId: s.lessonId,
          sectionId: s.draftSectionId,
          sectionTitle: "01-intro",
        },
        {
          id: b,
          title: "B",
          priority: 2,
          lessonId: s.lessonId,
          sectionId: s.draftSectionId,
          sectionTitle: "01-intro",
        },
      ],
      dependencies: [{ dependentId: b, prerequisiteId: a }],
    });
  });

  it("an unknown course is not found, exit 2", async () => {
    const { stdout, exitCode } = await run(["course", "graph", "nope"]);

    expect(exitCode).toBe(2);
    expect(stdout).toBe("");
  });
});

describe("help", () => {
  it("each verb has --help, and the overviews list them", async () => {
    const overview = (await run(["learning-goal", "--help"])).stdout;
    for (const verb of ["deps", "depend", "undepend"]) {
      expect(overview).toContain(`${verb} `);
      const help = await run(["learning-goal", verb, "--help"]);
      expect(help.exitCode).toBe(0);
      expect(help.stdout).toContain("Learning Goal Dependenc");
    }
    expect((await run(["course", "--help"])).stdout).toContain("graph <id>");
    const graph = await run(["course", "graph", "--help"]);
    expect(graph.exitCode).toBe(0);
    expect(graph.stdout).toContain("dependentId");
  });
});
