import { Either, Schema } from "effect";
import { getSnapshot, type Editor, type TLStoreSnapshot } from "tldraw";
import { after } from "@/packages/clock";
import { log } from "@/packages/log";
import {
  readStored,
  writeStored,
  removeStoredByPrefix,
} from "@/hooks/use-local-storage";
import {
  DEFAULT_PRIORITY,
  type PlanningGoal,
  type PlanningSeed,
} from "@/packages/planning-diagram/store";
import type {
  PlanningSlot,
  SharedPlanningSnapshot,
} from "@/packages/planning-diagram/tab-sync";

const canvasKey = (courseId: string) => `planning-diagram:${courseId}:canvas`;
const storeKey = (courseId: string) => `planning-diagram:${courseId}:store`;

const SAVE_DELAY_MS = 400;

const GoalSchema = Schema.Struct({
  id: Schema.String,
  sectionId: Schema.String,
  title: Schema.String,
  priority: Schema.optional(Schema.Number),
});

const DependencySchema = Schema.Struct({
  prerequisiteId: Schema.String,
  dependentId: Schema.String,
});

const PlanningStateSchema = Schema.Struct({
  sections: Schema.Array(
    Schema.Struct({ id: Schema.String, title: Schema.String })
  ),
  goals: Schema.Array(GoalSchema),
  dependencies: Schema.Array(DependencySchema),
});

const StoredShared = Schema.parseJson(
  Schema.Union(
    Schema.Struct({
      revision: Schema.Number,
      writer: Schema.String,
      snapshot: Schema.Struct({
        state: PlanningStateSchema,
        deleted: Schema.Array(
          Schema.Struct({
            goal: GoalSchema,
            dependencies: Schema.Array(DependencySchema),
          })
        ),
      }),
    }),
    PlanningStateSchema
  )
);

type StoredGoal = typeof GoalSchema.Type;

function readShared(
  courseId: string,
  priorityOf: (goalId: string) => number
): SharedPlanningSnapshot | null {
  const raw = readStored(storeKey(courseId));
  if (raw === null) return null;
  const decoded = Schema.decodeUnknownEither(StoredShared)(raw);
  if (Either.isLeft(decoded)) return null;
  const stored = decoded.right;
  const withPriority = (goal: StoredGoal): PlanningGoal => ({
    ...goal,
    priority: goal.priority ?? priorityOf(goal.id),
  });
  const state = "snapshot" in stored ? stored.snapshot.state : stored;
  const deleted = "snapshot" in stored ? stored.snapshot.deleted : [];
  return {
    revision: "snapshot" in stored ? stored.revision : 0,
    writer: "snapshot" in stored ? stored.writer : "",
    snapshot: {
      state: { ...state, goals: state.goals.map(withPriority) },
      deleted: deleted.map((record) => ({
        ...record,
        goal: withPriority(record.goal),
      })),
    },
  };
}

export function localPlanningSlot(
  courseId: string,
  seed: PlanningSeed
): PlanningSlot {
  const key = storeKey(courseId);
  const seeded = new Map(seed.goals.map((goal) => [goal.id, goal.priority]));
  const priorityOf = (goalId: string) => seeded.get(goalId) ?? DEFAULT_PRIORITY;
  return {
    read: () => readShared(courseId, priorityOf),
    write: (shared) => writeStored(key, JSON.stringify(shared)),
    subscribe(listener) {
      const onStorage = (event: StorageEvent) => {
        if (event.key === key || event.key === null) listener();
      };
      window.addEventListener("storage", onStorage);
      return () => window.removeEventListener("storage", onStorage);
    },
  };
}

export function forgetPlanningState(courseId: string) {
  try {
    removeStoredByPrefix([storeKey(courseId)]);
  } catch (error) {
    log.warn("Couldn't forget the saved planning store", error);
  }
}

const isStoreSnapshot = (value: unknown): value is TLStoreSnapshot =>
  typeof value === "object" &&
  value !== null &&
  "store" in value &&
  "schema" in value;

export function readSavedCanvas(courseId: string): TLStoreSnapshot | null {
  const raw = readStored(canvasKey(courseId));
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isStoreSnapshot(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function autosaveCanvas(editor: Editor, courseId: string): () => void {
  let cancel: (() => void) | null = null;
  const save = () => {
    cancel = null;
    writeStored(
      canvasKey(courseId),
      JSON.stringify(getSnapshot(editor.store).document)
    );
  };
  const flush = () => {
    if (!cancel) return;
    cancel();
    save();
  };
  const stopListening = editor.store.listen(
    () => {
      cancel?.();
      cancel = after(SAVE_DELAY_MS, save);
    },
    { scope: "document" }
  );
  window.addEventListener("pagehide", flush);
  return () => {
    flush();
    stopListening();
    window.removeEventListener("pagehide", flush);
  };
}
