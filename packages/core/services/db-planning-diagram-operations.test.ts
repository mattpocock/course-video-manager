import { describe, it, expect } from "@effect/vitest";
import { beforeAll, beforeEach } from "vitest";
import { Effect, Layer } from "effect";
import { PlanningDiagramOperationsService } from "./db-planning-diagram-operations.server.js";
import { DrizzleService } from "./drizzle-service.server.js";
import { courses, planningDiagrams } from "../db/schema.js";
import {
  createTestDb,
  truncateAllTables,
  type TestDb,
} from "../test-utils/test-db.js";
import { ActingUser } from "./acting-user.js";

let testDb: TestDb;
let testLayer: Layer.Layer<PlanningDiagramOperationsService>;

beforeAll(async () => {
  testDb = (await createTestDb()).testDb;
  testLayer = PlanningDiagramOperationsService.Default.pipe(
    Layer.provide(Layer.succeed(DrizzleService, DrizzleService.make(testDb)))
  );
});

beforeEach(async () => {
  await truncateAllTables(testDb);
});

const makeCourse = () =>
  Effect.promise(async () => {
    const [course] = await testDb
      .insert(courses)
      .values({ name: "Course" })
      .returning();
    if (!course) throw new Error("No course");
    return course.id;
  });

const documentA = { schema: { schemaVersion: 2 }, store: { "shape:a": {} } };
const documentB = { schema: { schemaVersion: 2 }, store: { "shape:b": {} } };

describe("Planning Diagram document", () => {
  it.effect("a Course with none saved has no document, at Rev 0", () =>
    Effect.gen(function* () {
      const courseId = yield* makeCourse();
      const diagrams = yield* PlanningDiagramOperationsService;

      expect(yield* diagrams.getPlanningDiagram(courseId)).toEqual({
        courseId,
        document: null,
        rev: 0,
      });
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("each save carries the Rev it read, and bumps it", () =>
    Effect.gen(function* () {
      const courseId = yield* makeCourse();
      const diagrams = yield* PlanningDiagramOperationsService;

      const first = yield* diagrams.savePlanningDiagram(courseId, documentA, 0);
      const second = yield* diagrams.savePlanningDiagram(
        courseId,
        documentB,
        first.rev
      );

      expect(first.rev).toBe(1);
      expect(second.rev).toBe(2);
      expect(yield* diagrams.getPlanningDiagram(courseId)).toEqual({
        courseId,
        document: documentB,
        rev: 2,
      });
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect(
    "keeps only the notes and drawings: a box saved or already stored is never read back",
    () =>
      Effect.gen(function* () {
        const courseId = yield* makeCourse();
        const diagrams = yield* PlanningDiagramOperationsService;
        const note = { typeName: "shape", type: "text", parentId: "page:page" };
        const withBoxes = {
          schema: { schemaVersion: 2 },
          store: {
            "shape:note": note,
            "shape:goal": { typeName: "shape", type: "cvm-learning-goal" },
            "shape:lesson": { typeName: "shape", type: "cvm-lesson" },
          },
        };
        const notesAndDrawings = {
          schema: { schemaVersion: 2 },
          store: { "shape:note": note },
        };

        const saved = yield* diagrams.savePlanningDiagram(
          courseId,
          withBoxes,
          0
        );
        expect(saved.document).toEqual(notesAndDrawings);
        const [stored] = yield* Effect.promise(() =>
          testDb
            .select({ document: planningDiagrams.document })
            .from(planningDiagrams)
        );
        expect(stored?.document).toEqual(notesAndDrawings);

        yield* Effect.promise(() =>
          testDb.update(planningDiagrams).set({ document: withBoxes })
        );
        expect((yield* diagrams.getPlanningDiagram(courseId)).document).toEqual(
          notesAndDrawings
        );
      }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("refuses a save from a stale copy, and writes nothing", () =>
    Effect.gen(function* () {
      const courseId = yield* makeCourse();
      const diagrams = yield* PlanningDiagramOperationsService;
      yield* diagrams.savePlanningDiagram(courseId, documentA, 0);

      const error = yield* diagrams
        .savePlanningDiagram(courseId, documentB, 0)
        .pipe(Effect.flip);

      expect(error).toMatchObject({
        _tag: "StaleWriteError",
        expectedRev: 0,
        currentRev: 1,
        message:
          "This Planning Diagram changed elsewhere. Reload to see the latest.",
      });
      expect(yield* diagrams.getPlanningDiagram(courseId)).toMatchObject({
        document: documentA,
        rev: 1,
      });
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );

  it.effect("names a missing Course as not found", () =>
    Effect.gen(function* () {
      const diagrams = yield* PlanningDiagramOperationsService;

      const read = yield* diagrams.getPlanningDiagram("gone").pipe(Effect.flip);
      const save = yield* diagrams
        .savePlanningDiagram("gone", documentA, 0)
        .pipe(Effect.flip);

      expect(read._tag).toBe("NotFoundError");
      expect(save._tag).toBe("NotFoundError");
    }).pipe(Effect.provide(Layer.merge(testLayer, ActingUser.test)))
  );
});
