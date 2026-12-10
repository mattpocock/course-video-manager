import type { Database } from "./drizzle-service.server.js";
import { chapters, clipMockups, clips } from "../db/schema.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import type { TimelineKey } from "../lib/timeline.js";

const tableOf = {
  clip: clips,
  chapter: chapters,
  clipMockup: clipMockups,
} as const;

export const writeTimelineKeys = (db: Database, keys: readonly TimelineKey[]) =>
  Effect.tryPromise({
    try: () =>
      db.transaction(async (tx) => {
        for (const key of keys) {
          const table = tableOf[key.type];
          await tx
            .update(table)
            .set({ order: key.order })
            .where(eq(table.id, key.id));
        }
      }),
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });
