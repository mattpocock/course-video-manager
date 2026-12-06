import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { eq } from "drizzle-orm";
import { LearningGoalOperationsService } from "./db-learning-goal-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { courses, courseVersions, sections } from "../db/schema.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";

let testDb: TestDb;
let testLayer: Layer.Layer<LearningGoalOperationsService>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = LearningGoalOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const makeSection = async (sectionId: string) => {
  const [course] = await testDb
    .insert(courses)
    .values({ name: `course-${sectionId}` })
    .returning();
  if (!course) throw new Error("No course");
  const [version] = await testDb
    .insert(courseVersions)
    .values({ repoId: course.id, name: "v1", commitState: "draft" })
    .returning();
  if (!version) throw new Error("No version");
  await testDb
    .insert(sections)
    .values({ id: sectionId, repoVersionId: version.id, order: 1 });
};

const publishVersionOf = async (sectionId: string) => {
  const [section] = await testDb
    .select({ repoVersionId: sections.repoVersionId })
    .from(sections)
    .where(eq(sections.id, sectionId));
  if (!section) throw new Error(`No section ${sectionId}`);
  await testDb
    .update(courseVersions)
    .set({ commitState: "published" })
    .where(eq(courseVersions.id, section.repoVersionId));
};

const makeSiblingSection = async (sectionId: string, siblingId: string) => {
  const [section] = await testDb
    .select({ repoVersionId: sections.repoVersionId })
    .from(sections)
    .where(eq(sections.id, sectionId));
  if (!section) throw new Error(`No section ${sectionId}`);
  await testDb.insert(sections).values({
    id: siblingId,
    repoVersionId: section.repoVersionId,
    order: 2,
  });
};

describe("createLearningGoal under a chosen id", () => {
  it.effect("keeps the id the caller chose", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeSection("section-1"));
      const svc = yield* LearningGoalOperationsService;

      const goal = yield* svc.createLearningGoal(
        "section-1",
        { title: "Chosen" },
        null,
        { id: "goal-chosen" }
      );

      expect(goal.id).toBe("goal-chosen");
      const fetched = yield* svc.getLearningGoalById("goal-chosen");
      expect(fetched.title).toBe("Chosen");
    }).pipe(Effect.provide(testLayer))
  );
});

describe("moveLearningGoalToSection", () => {
  it.effect("moves the goal to the end of another Section", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeSection("section-1"));
      yield* Effect.promise(() => makeSiblingSection("section-1", "section-2"));
      const svc = yield* LearningGoalOperationsService;
      const moving = yield* svc.createLearningGoal("section-1", {
        title: "Moving",
      });
      const already = yield* svc.createLearningGoal("section-2");

      yield* svc.moveLearningGoalToSection(moving.id, "section-2");

      const target = yield* svc.listLearningGoalsBySectionId("section-2");
      expect(target.map((g) => g.id)).toEqual([already.id, moving.id]);
      expect(target[1]?.title).toBe("Moving");
      const source = yield* svc.listLearningGoalsBySectionId("section-1");
      expect(source).toHaveLength(0);
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("refuses a Section in another CourseVersion", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeSection("section-1"));
      yield* Effect.promise(() => makeSection("elsewhere"));
      const svc = yield* LearningGoalOperationsService;
      const goal = yield* svc.createLearningGoal("section-1");

      const result = yield* svc
        .moveLearningGoalToSection(goal.id, "elsewhere")
        .pipe(Effect.either);

      expect(result._tag).toBe("Left");
      const fetched = yield* svc.getLearningGoalById(goal.id);
      expect(fetched.sectionId).toBe("section-1");
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("fails once the owning version is no longer a Draft", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeSection("section-1"));
      yield* Effect.promise(() => makeSiblingSection("section-1", "section-2"));
      const svc = yield* LearningGoalOperationsService;
      const goal = yield* svc.createLearningGoal("section-1");
      yield* Effect.promise(() => publishVersionOf("section-1"));

      const result = yield* svc
        .moveLearningGoalToSection(goal.id, "section-2")
        .pipe(Effect.either);
      expect(result._tag).toBe("Left");
    }).pipe(Effect.provide(testLayer))
  );
});

describe("restoreLearningGoal", () => {
  it.effect(
    "brings an archived goal back under its id, at its Section's end",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => makeSection("section-1"));
        const svc = yield* LearningGoalOperationsService;
        const restored = yield* svc.createLearningGoal("section-1", {
          title: "Back again",
        });
        yield* svc.deleteLearningGoal(restored.id);
        const later = yield* svc.createLearningGoal("section-1");

        yield* svc.restoreLearningGoal({
          id: restored.id,
          sectionId: "section-1",
          title: "Back again",
          priority: 2,
        });

        const listed = yield* svc.listLearningGoalsBySectionId("section-1");
        expect(listed.map((g) => g.id)).toEqual([later.id, restored.id]);
      }).pipe(Effect.provide(testLayer))
  );

  it.effect("creates the goal under its id when no row has it", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeSection("section-1"));
      const svc = yield* LearningGoalOperationsService;

      yield* svc.restoreLearningGoal({
        id: "never-saved",
        sectionId: "section-1",
        title: "Never saved",
        priority: 1,
      });

      const fetched = yield* svc.getLearningGoalById("never-saved");
      const [section] = yield* Effect.promise(() =>
        testDb
          .select({ repoVersionId: sections.repoVersionId })
          .from(sections)
          .where(eq(sections.id, "section-1"))
      );
      expect(fetched).toMatchObject({
        title: "Never saved",
        priority: 1,
        archived: false,
        repoVersionId: section?.repoVersionId,
        lessonId: null,
      });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("leaves a live goal as it is", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeSection("section-1"));
      const svc = yield* LearningGoalOperationsService;
      const live = yield* svc.createLearningGoal("section-1", {
        title: "Live",
      });

      yield* svc.restoreLearningGoal({
        id: live.id,
        sectionId: "section-1",
        title: "Something else",
        priority: 3,
      });

      const fetched = yield* svc.getLearningGoalById(live.id);
      expect(fetched).toMatchObject({ title: "Live", order: live.order });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("fails once the owning version is no longer a Draft", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => makeSection("section-1"));
      const svc = yield* LearningGoalOperationsService;
      const goal = yield* svc.createLearningGoal("section-1");
      yield* svc.deleteLearningGoal(goal.id);
      yield* Effect.promise(() => publishVersionOf("section-1"));

      const result = yield* svc
        .restoreLearningGoal({
          id: goal.id,
          sectionId: "section-1",
          title: "",
          priority: 2,
        })
        .pipe(Effect.either);
      expect(result._tag).toBe("Left");
    }).pipe(Effect.provide(testLayer))
  );
});
