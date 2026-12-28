import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { courses } from "../db/schema.js";
import { authorize } from "./authorize.server.js";
import type { Database } from "./drizzle-service.server.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import { recordEdit } from "./edit-log.server.js";

export const makeSetCourseSettings = (db: Database) =>
  Effect.fn("setCourseSettings")(function* (opts: {
    readonly repoId: string;
    readonly agentsMayMerge: boolean;
  }) {
    yield* authorize(db, "course.settings.manage", opts.repoId);
    const [updated] = yield* Effect.tryPromise({
      try: () =>
        db
          .update(courses)
          .set({ agentsMayMerge: opts.agentsMayMerge })
          .where(eq(courses.id, opts.repoId))
          .returning(),
      catch: (cause) => new UnknownDBServiceError({ cause }),
    });

    if (!updated) {
      return yield* new NotFoundError({
        type: "setCourseSettings",
        params: { repoId: opts.repoId },
      });
    }

    yield* recordEdit(db, {
      kind: "course",
      id: opts.repoId,
      action: "update",
    });
    return updated;
  });
