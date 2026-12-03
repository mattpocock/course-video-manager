import {
  parse409Message,
  VERSION_NOT_DRAFT_MESSAGE,
} from "@/services/version-not-draft-message";
import { isStaleWriteMessage } from "@/services/stale-write-message";

export type CourseEditorConflict = {
  kind: "stale-write" | "version-not-draft" | "divergence";
  message: string;
};

export function classifyCourseEditorConflict(
  body: string
): CourseEditorConflict {
  const message = parse409Message(body);
  if (message === VERSION_NOT_DRAFT_MESSAGE) {
    return { kind: "version-not-draft", message };
  }
  if (isStaleWriteMessage(message)) return { kind: "stale-write", message };
  return { kind: "divergence", message };
}
