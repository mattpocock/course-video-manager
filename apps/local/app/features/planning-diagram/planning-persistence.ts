import { Either, Schema } from "effect";
import { getSnapshot, type Editor, type TLStoreSnapshot } from "tldraw";
import { after } from "@/packages/clock";
import { log } from "@/packages/log";
import {
  readStored,
  writeStored,
  removeStoredByPrefix,
} from "@/hooks/use-local-storage";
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

function readShared(courseId: string): SharedPlanningSnapshot | null {
  const raw = readStored(storeKey(courseId));
  if (raw === null) return null;
  const decoded = Schema.decodeUnknownEither(StoredShared)(raw);
  if (Either.isLeft(decoded)) return null;
  const stored = decoded.right;
  return "snapshot" in stored
    ? stored
    : { revision: 0, writer: "", snapshot: { state: stored, deleted: [] } };
}

export function localPlanningSlot(courseId: string): PlanningSlot {
  const key = storeKey(courseId);
  return {
    read: () => readShared(courseId),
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
