import { VERSION_NOT_DRAFT_MESSAGE } from "@/services/version-not-draft-message";
import { isStaleWriteMessage } from "@/services/stale-write-message";

export type CourseEditorRefusal = { refused: string };

export type CourseEditorConflict = {
  kind: "stale-write" | "version-not-draft" | "divergence";
  message: string;
};

const isRefusal = (data: unknown): data is CourseEditorRefusal =>
  typeof data === "object" &&
  data !== null &&
  "refused" in data &&
  typeof data.refused === "string";

export function readCourseEditorRefusal(
  data: unknown
): CourseEditorConflict | null {
  if (!isRefusal(data)) return null;
  const message = data.refused;
  if (message === VERSION_NOT_DRAFT_MESSAGE) {
    return { kind: "version-not-draft", message };
  }
  if (isStaleWriteMessage(message)) return { kind: "stale-write", message };
  return { kind: "divergence", message };
}

type RefusalListener = (conflict: CourseEditorConflict) => void;

const listeners = new Set<RefusalListener>();

export function onCourseEditorRefusal(listener: RefusalListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function reportCourseEditorResult(result: unknown): void {
  const conflict = readCourseEditorRefusal(result);
  if (conflict === null) return;
  for (const listener of listeners) listener(conflict);
}
