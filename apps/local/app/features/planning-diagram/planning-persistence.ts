import { getSnapshot, type Editor, type TLStoreSnapshot } from "tldraw";
import { after } from "@/packages/clock";
import { readStored, writeStored } from "@/hooks/use-local-storage";

const canvasKey = (courseId: string) => `planning-diagram:${courseId}:canvas`;
const SAVE_DELAY_MS = 400;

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
