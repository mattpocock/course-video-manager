import { Either, Schema } from "effect";
import { getSnapshot, type Editor, type TLStoreSnapshot } from "tldraw";
import { after } from "@/packages/clock";
import { log } from "@/packages/log";
import {
  readStored,
  writeStored,
  removeStoredByPrefix,
} from "@/hooks/use-local-storage";
import type { PlanningState } from "@/packages/planning-diagram/store";

const canvasKey = (courseId: string) => `planning-diagram:${courseId}:canvas`;
const storeKey = (courseId: string) => `planning-diagram:${courseId}:store`;

const SAVE_DELAY_MS = 400;

const StoredPlanningState = Schema.parseJson(
  Schema.Struct({
    sections: Schema.Array(
      Schema.Struct({ id: Schema.String, title: Schema.String })
    ),
    goals: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        sectionId: Schema.String,
        title: Schema.String,
      })
    ),
    dependencies: Schema.Array(
      Schema.Struct({
        prerequisiteId: Schema.String,
        dependentId: Schema.String,
      })
    ),
  })
);

export function readSavedPlanningState(courseId: string): PlanningState | null {
  const raw = readStored(storeKey(courseId));
  if (raw === null) return null;
  const decoded = Schema.decodeUnknownEither(StoredPlanningState)(raw);
  return Either.isRight(decoded) ? decoded.right : null;
}

export function savePlanningState(courseId: string, state: PlanningState) {
  writeStored(storeKey(courseId), JSON.stringify(state));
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
