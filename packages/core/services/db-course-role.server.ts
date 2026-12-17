import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { courses } from "../db/schema.js";
import type { CourseRole } from "../features/courses/course-role.js";
import type { Database } from "./drizzle-service.server.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import { recordEdit } from "./edit-log.server.js";

export const makeUpdateCourseRole = (db: Database) =>
  Effect.fn("updateCourseRole")(function* (opts: {
    readonly repoId: string;
    readonly role: CourseRole | null;
  }) {
    const [updated] = yield* Effect.tryPromise({
      try: () =>
        db
          .update(courses)
          .set({ role: opts.role })
          .where(eq(courses.id, opts.repoId))
          .returning(),
      catch: (cause) => new UnknownDBServiceError({ cause }),
    });

    if (!updated) {
      return yield* new NotFoundError({
        type: "updateCourseRole",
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
