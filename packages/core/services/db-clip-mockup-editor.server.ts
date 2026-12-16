import { and, eq, inArray } from "drizzle-orm";
import { Effect } from "effect";
import { generateKeyBetween } from "fractional-indexing";
import { clipMockups } from "../db/schema.js";
import { timelineKeys, type TimelineKey } from "../lib/timeline.js";
import { lockAnimatic } from "./db-animatic-order.server.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import { readTimeline } from "./db-timeline.server.js";
import { requireDraftForVideo } from "./draft-guard.server.js";
import type { Database } from "./drizzle-service.server.js";
import { recordEdit, recordEdits } from "./edit-log.server.js";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

export const unarchiveClipMockups = Effect.fn("unarchiveClipMockups")(
  function* (db: Database, ids: ReadonlyArray<string>) {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const archived = yield* makeDbCall(() =>
      db.query.clipMockups.findMany({
        where: and(
          inArray(clipMockups.id, unique),
          eq(clipMockups.archived, true)
        ),
        columns: { id: true, videoId: true },
      })
    );
    const found = new Set(archived.map((r) => r.id));
    const missing = unique.find((id) => !found.has(id));
    if (missing !== undefined) {
      return yield* new NotFoundError({
        type: "clipMockup",
        params: { id: missing },
      });
    }
    for (const videoId of new Set(archived.map((r) => r.videoId))) {
      yield* requireDraftForVideo(db, videoId);
    }
    const rows = yield* makeDbCall(() =>
      db
        .update(clipMockups)
        .set({ archived: false })
        .where(inArray(clipMockups.id, unique))
        .returning()
    );
    yield* recordEdits(db, "clip-mockup", unique, "restore");
    return rows;
  }
);

export type StepDirection = "up" | "down";

export const oneStepAlong = (
  items: readonly TimelineKey[],
  index: number,
  direction: StepDirection
): { readonly order: string; readonly beforeId: string | null } | null => {
  const rest = items.filter((_, i) => i !== index);
  const at = direction === "up" ? index - 1 : index + 1;
  if (index === -1 || at < 0 || at > rest.length) return null;
  return {
    order: generateKeyBetween(
      rest[at - 1]?.order ?? null,
      rest[at]?.order ?? null
    ),
    beforeId: rest[at]?.id ?? null,
  };
};

export const stepClipMockup = <E = never>(
  db: Database,
  id: string,
  direction: StepDirection,
  check: (
    items: readonly TimelineKey[],
    beforeId: string | null
  ) => Effect.Effect<void, E> = () => Effect.void
) =>
  Effect.gen(function* () {
    const row = yield* makeDbCall(() =>
      db.query.clipMockups.findFirst({
        where: and(eq(clipMockups.id, id), eq(clipMockups.archived, false)),
        columns: { videoId: true },
      })
    );
    if (!row) {
      return yield* new NotFoundError({ type: "clipMockup", params: { id } });
    }
    yield* requireDraftForVideo(db, row.videoId);
    yield* lockAnimatic(db, row.videoId);

    const items = timelineKeys(yield* readTimeline(db, row.videoId));
    const index = items.findIndex(
      (item) => item.type === "clipMockup" && item.id === id
    );
    const step = oneStepAlong(items, index, direction);
    if (step === null) return false;
    yield* check(items, step.beforeId);

    yield* makeDbCall(() =>
      db
        .update(clipMockups)
        .set({ order: step.order })
        .where(eq(clipMockups.id, id))
    );
    yield* recordEdit(db, { kind: "clip-mockup", id, action: "move" });
    return true;
  }).pipe(Effect.withSpan("stepClipMockup"));
