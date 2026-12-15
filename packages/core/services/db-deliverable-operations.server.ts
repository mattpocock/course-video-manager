import { DrizzleService, type Database } from "./drizzle-service.server.js";
import {
  deliverables,
  deliverablesCourses,
  deliverablesPitches,
} from "../db/schema.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import { asc, eq } from "drizzle-orm";
import { bumpRev, type ExpectedRev } from "./stale-write-guard.server.js";
import { transactionalizeWrites } from "./with-db-transaction.server.js";
import { Effect } from "effect";
import { now } from "../features/time/clock.js";

const makeDbCall = <T>(fn: () => Promise<T>) => {
  return Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });
};

export const createDeliverableOperations = (db: Database) => {
  const listDeliverables = Effect.fn("listDeliverables")(function* () {
    return yield* makeDbCall(() =>
      db.query.deliverables.findMany({
        where: eq(deliverables.archived, false),
        orderBy: [asc(deliverables.date), asc(deliverables.createdAt)],
        with: {
          deliverablesCourses: { columns: { courseId: true } },
          deliverablesPitches: { columns: { pitchId: true } },
        },
      })
    );
  });

  /**
   * One Deliverable by id, links included — same shape as a `listDeliverables`
   * row. Returns undefined when the id is unknown; archived rows ARE returned
   * (unlike listDeliverables), so callers decide what archived means to them.
   */
  const getDeliverableById = Effect.fn("getDeliverableById")(function* (
    id: string
  ) {
    return yield* makeDbCall(() =>
      db.query.deliverables.findFirst({
        where: eq(deliverables.id, id),
        with: {
          deliverablesCourses: { columns: { courseId: true } },
          deliverablesPitches: { columns: { pitchId: true } },
        },
      })
    );
  });

  const createDeliverable = Effect.fn("createDeliverable")(function* (input: {
    title: string;
    date: string;
    notes?: string;
    /** Omitted => the column default, `planned`. */
    status?: "planned" | "done" | "cancelled";
    courseIds?: readonly string[];
    pitchIds?: readonly string[];
  }) {
    const results = yield* makeDbCall(() =>
      db
        .insert(deliverables)
        .values({
          title: input.title,
          date: input.date,
          notes: input.notes || null,
          ...(input.status === undefined ? {} : { status: input.status }),
        })
        .returning()
    );

    const deliverable = results[0];

    if (!deliverable) {
      return yield* new UnknownDBServiceError({
        cause: "No deliverable was returned from the database",
      });
    }

    if (input.courseIds && input.courseIds.length > 0) {
      yield* makeDbCall(() =>
        db.insert(deliverablesCourses).values(
          input.courseIds!.map((courseId) => ({
            deliverableId: deliverable.id,
            courseId,
          }))
        )
      );
    }

    if (input.pitchIds && input.pitchIds.length > 0) {
      yield* makeDbCall(() =>
        db.insert(deliverablesPitches).values(
          input.pitchIds!.map((pitchId) => ({
            deliverableId: deliverable.id,
            pitchId,
          }))
        )
      );
    }

    return deliverable;
  });

  const updateDeliverableStatus = Effect.fn("updateDeliverableStatus")(
    function* (input: {
      id: string;
      status: "planned" | "done" | "cancelled";
      expectedRev: ExpectedRev;
    }) {
      yield* bumpRev(db, "deliverable", input.id, input.expectedRev);
      const results = yield* makeDbCall(() =>
        db
          .update(deliverables)
          .set({ status: input.status, updatedAt: now() })
          .where(eq(deliverables.id, input.id))
          .returning()
      );

      const deliverable = results[0];

      if (!deliverable) {
        return yield* new UnknownDBServiceError({
          cause: "Deliverable not found",
        });
      }

      return deliverable;
    }
  );

  const updateDeliverable = Effect.fn("updateDeliverable")(function* (input: {
    id: string;
    title: string;
    date: string;
    notes?: string;
    status: "planned" | "done" | "cancelled";
    courseIds?: readonly string[];
    pitchIds?: readonly string[];
    expectedRev: ExpectedRev;
  }) {
    yield* bumpRev(db, "deliverable", input.id, input.expectedRev);
    const results = yield* makeDbCall(() =>
      db
        .update(deliverables)
        .set({
          title: input.title,
          date: input.date,
          notes: input.notes || null,
          status: input.status,
          updatedAt: now(),
        })
        .where(eq(deliverables.id, input.id))
        .returning()
    );

    const deliverable = results[0];

    if (!deliverable) {
      return yield* new UnknownDBServiceError({
        cause: "Deliverable not found",
      });
    }

    if (input.courseIds !== undefined) {
      yield* makeDbCall(() =>
        db
          .delete(deliverablesCourses)
          .where(eq(deliverablesCourses.deliverableId, input.id))
      );
      if (input.courseIds.length > 0) {
        yield* makeDbCall(() =>
          db.insert(deliverablesCourses).values(
            input.courseIds!.map((courseId) => ({
              deliverableId: input.id,
              courseId,
            }))
          )
        );
      }
    }

    if (input.pitchIds !== undefined) {
      yield* makeDbCall(() =>
        db
          .delete(deliverablesPitches)
          .where(eq(deliverablesPitches.deliverableId, input.id))
      );
      if (input.pitchIds.length > 0) {
        yield* makeDbCall(() =>
          db.insert(deliverablesPitches).values(
            input.pitchIds!.map((pitchId) => ({
              deliverableId: input.id,
              pitchId,
            }))
          )
        );
      }
    }

    return deliverable;
  });

  const duplicateDeliverable = Effect.fn("duplicateDeliverable")(function* (
    id: string
  ) {
    const existing = yield* makeDbCall(() =>
      db.query.deliverables.findFirst({
        where: eq(deliverables.id, id),
      })
    );

    if (!existing) {
      return yield* new UnknownDBServiceError({
        cause: "Deliverable not found",
      });
    }

    const [y, m, d] = existing.date.split("-").map(Number);
    const dt = new Date(y!, m! - 1, d!);
    dt.setDate(dt.getDate() + 7);
    const yy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, "0");
    const dd = String(dt.getDate()).padStart(2, "0");
    const newDate = `${yy}-${mm}-${dd}`;

    const inserted = yield* makeDbCall(() =>
      db
        .insert(deliverables)
        .values({
          title: existing.title,
          date: newDate,
          notes: existing.notes,
        })
        .returning()
    );

    const created = inserted[0];
    if (!created) {
      return yield* new UnknownDBServiceError({
        cause: "No deliverable was returned from the database",
      });
    }

    return { created };
  });

  const archiveDeliverable = Effect.fn("archiveDeliverable")(function* (
    id: string
  ) {
    const results = yield* makeDbCall(() =>
      db
        .update(deliverables)
        .set({ archived: true, updatedAt: now() })
        .where(eq(deliverables.id, id))
        .returning()
    );

    const deliverable = results[0];

    if (!deliverable) {
      return yield* new UnknownDBServiceError({
        cause: "Deliverable not found",
      });
    }

    return deliverable;
  });

  return {
    listDeliverables,
    getDeliverableById,
    createDeliverable,
    updateDeliverableStatus,
    updateDeliverable,
    duplicateDeliverable,
    archiveDeliverable,
  };
};

export class DeliverableOperationsService extends Effect.Service<DeliverableOperationsService>()(
  "DeliverableOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return transactionalizeWrites(db, createDeliverableOperations, [
        "updateDeliverableStatus",
        "updateDeliverable",
      ]);
    }),
  }
) {}
