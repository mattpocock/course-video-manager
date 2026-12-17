import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { ActingUser } from "@cvm/core/services/acting-user";
import { BranchBarService } from "@cvm/core/services/branch-bar.server";
import { NodeContext } from "@effect/platform-node";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { LearningGoalDependencyOperationsService } from "@/services/db-learning-goal-dependency-operations.server";
import { LearningGoalOperationsService } from "@/services/db-learning-goal-operations.server";
import { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import * as schema from "@/db/schema";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "@/test-utils/test-db";
import { savePlanningDiagramDocument } from "./planning-diagram-writes.server";
import { loadPlanningSeed } from "./planning-seed.server";

let testDb: TestDb;
let testLayer: Layer.Layer<
  | CourseOperationsService
  | LearningGoalOperationsService
  | LearningGoalDependencyOperationsService
  | PlanningDiagramOperationsService
  | BranchBarService
  | NodeContext.NodeContext
  | ActingUser
>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = Layer.mergeAll(
    CourseOperationsService.Default,
    LearningGoalOperationsService.Default,
    LearningGoalDependencyOperationsService.Default,
    PlanningDiagramOperationsService.Default,
    BranchBarService.Default,
    NodeContext.layer
  ).pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb))),
    Layer.merge(ActingUser.test)
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
  await testDb.insert(schema.courses).values([
    { id: "course-1", name: "Synthetic course" },
    { id: "course-2", name: "Other synthetic course" },
  ]);
  await testDb.insert(schema.commits).values({
    id: "version-1",
    repoId: "course-1",
    name: "Draft",
    commitState: "draft",
  });
});

const doc = (name: string) => ({
  schema: { schemaVersion: 2 },
  store: { [`shape:${name}`]: { id: `shape:${name}` } },
});

describe("saving the Planning Diagram document", () => {
  it.effect("a first save for a Course with none is saved at Rev 1", () =>
    Effect.gen(function* () {
      const answer = yield* savePlanningDiagramDocument("course-1", {
        document: doc("placed"),
        rev: 0,
      });
      expect(answer).toEqual({ ok: true, rev: 1 });

      const loaded = yield* loadPlanningSeed("course-1");
      expect(loaded.diagram).toEqual({ document: doc("placed"), rev: 1 });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("a Course with none loads with no document at Rev 0", () =>
    Effect.gen(function* () {
      const loaded = yield* loadPlanningSeed("course-1");
      expect(loaded.diagram).toEqual({ document: null, rev: 0 });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("each save carries the Rev it read", () =>
    Effect.gen(function* () {
      yield* savePlanningDiagramDocument("course-1", {
        document: doc("placed"),
        rev: 0,
      });
      const answer = yield* savePlanningDiagramDocument("course-1", {
        document: doc("moved"),
        rev: 1,
      });
      expect(answer).toEqual({ ok: true, rev: 2 });
      const loaded = yield* loadPlanningSeed("course-1");
      expect(loaded.diagram).toEqual({ document: doc("moved"), rev: 2 });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("a Stale Write is refused and changes nothing", () =>
    Effect.gen(function* () {
      yield* savePlanningDiagramDocument("course-1", {
        document: doc("laptop"),
        rev: 0,
      });
      const answer = yield* savePlanningDiagramDocument("course-1", {
        document: doc("desktop"),
        rev: 0,
      });
      expect(answer).toEqual({
        ok: false,
        refused:
          "This Planning Diagram changed elsewhere. Reload to see the latest.",
      });
      const loaded = yield* loadPlanningSeed("course-1");
      expect(loaded.diagram).toEqual({ document: doc("laptop"), rev: 1 });
    }).pipe(Effect.provide(testLayer))
  );

  it.effect("each Course keeps its own document", () =>
    Effect.gen(function* () {
      yield* savePlanningDiagramDocument("course-2", {
        document: doc("other"),
        rev: 0,
      });
      const loaded = yield* loadPlanningSeed("course-1");
      expect(loaded.diagram).toEqual({ document: null, rev: 0 });
    }).pipe(Effect.provide(testLayer))
  );
});
