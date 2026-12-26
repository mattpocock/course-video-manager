import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { lessons, recordingSessions, sections, videos } from "../db/schema.js";
import { branchRefused } from "./branch-lookup.server.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";

export const refuseWhileRecording = Effect.fn("refuseWhileRecording")(
  function* (
    db: Database,
    branch: { readonly courseId: string; readonly name: string },
    draftId: string
  ) {
    const [live] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ id: recordingSessions.id })
          .from(recordingSessions)
          .innerJoin(videos, eq(videos.id, recordingSessions.videoId))
          .innerJoin(lessons, eq(lessons.id, videos.lessonId))
          .innerJoin(sections, eq(sections.id, lessons.sectionId))
          .where(
            and(
              eq(sections.commitId, draftId),
              eq(recordingSessions.status, "recording")
            )
          )
          .limit(1),
      catch: (cause) => new UnknownDBServiceError({ cause }),
    });
    if (live === undefined) return;
    return yield* branchRefused(db, branch.courseId, branch.name, "recording");
  }
);
