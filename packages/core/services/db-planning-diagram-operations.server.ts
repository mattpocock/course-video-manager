import { DrizzleService, type Database } from "./drizzle-service.server.js";
import { courses, planningDiagrams } from "../db/schema.js";
import {
  NotFoundError,
  StaleWriteError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import { and, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { staleWriteMessage } from "./stale-write-message.js";
import { createDiagramLayoutOperations } from "./db-diagram-layout-operations.server.js";
import { notesAndDrawingsOf } from "../lib/planning-notes-and-drawings.js";
import { recordEdit } from "./edit-log.server.js";
import { transactionalizeWrites } from "./with-db-transaction.server.js";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export interface PlanningDiagramDocument {
  courseId: string;
  document: unknown;
  rev: number;
}

const createPlanningDiagramOperations = (db: Database) => {
  const requireCourse = (courseId: string) =>
    makeDbCall(() =>
      db
        .select({ id: courses.id })
        .from(courses)
        .where(eq(courses.id, courseId))
    ).pipe(
      Effect.flatMap(([row]) =>
        row
          ? Effect.void
          : new NotFoundError({ type: "course", params: { id: courseId } })
      )
    );

  const getPlanningDiagram = Effect.fn("getPlanningDiagram")(function* (
    courseId: string
  ) {
    yield* requireCourse(courseId);
    const [row] = yield* makeDbCall(() =>
      db
        .select({
          document: planningDiagrams.document,
          rev: planningDiagrams.rev,
        })
        .from(planningDiagrams)
        .where(eq(planningDiagrams.courseId, courseId))
    );
    return {
      courseId,
      document: row ? notesAndDrawingsOf(row.document) : null,
      rev: row?.rev ?? 0,
    } satisfies PlanningDiagramDocument;
  });

  const savePlanningDiagram = Effect.fn("savePlanningDiagram")(function* (
    courseId: string,
    sent: unknown,
    expectedRev: number
  ) {
    yield* requireCourse(courseId);
    const document = notesAndDrawingsOf(sent);
    const bumped = sql`${planningDiagrams.rev} + 1`;
    const saved = yield* makeDbCall(() =>
      expectedRev === 0
        ? db
            .insert(planningDiagrams)
            .values({ courseId, document, rev: 1 })
            .onConflictDoUpdate({
              target: planningDiagrams.courseId,
              set: { document, rev: bumped, updatedAt: sql`CURRENT_TIMESTAMP` },
              setWhere: eq(planningDiagrams.rev, 0),
            })
            .returning({ id: planningDiagrams.id, rev: planningDiagrams.rev })
        : db
            .update(planningDiagrams)
            .set({ document, rev: bumped, updatedAt: sql`CURRENT_TIMESTAMP` })
            .where(
              and(
                eq(planningDiagrams.courseId, courseId),
                eq(planningDiagrams.rev, expectedRev)
              )
            )
            .returning({ id: planningDiagrams.id, rev: planningDiagrams.rev })
    );
    const [row] = saved;
    if (row) {
      yield* recordEdit(db, {
        kind: "planning-diagram",
        id: row.id,
        action: expectedRev === 0 ? "create" : "update",
      });
      return {
        courseId,
        document,
        rev: row.rev,
      } satisfies PlanningDiagramDocument;
    }
    const current = yield* getPlanningDiagram(courseId);
    return yield* new StaleWriteError({
      noun: "planningDiagram",
      id: courseId,
      expectedRev,
      currentRev: current.rev,
      message: staleWriteMessage("Planning Diagram"),
    });
  });

  return {
    getPlanningDiagram,
    savePlanningDiagram,
    ...createDiagramLayoutOperations(db),
  };
};

export class PlanningDiagramOperationsService extends Effect.Service<PlanningDiagramOperationsService>()(
  "PlanningDiagramOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return transactionalizeWrites(db, createPlanningDiagramOperations, [
        "savePlanningDiagram",
        "setBox",
        "removeBox",
        "setSectionColour",
        "setArrowBend",
      ]);
    }),
  }
) {}
