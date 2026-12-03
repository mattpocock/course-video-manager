import { beatRevs } from "./beat-revs";
import { onCourseEditorRefusal } from "@/features/course-view/course-editor-failure";
import { toastStaleWrite } from "@/lib/stale-write-toast";

const BEAT_EDITS = new Set([
  "rename-beat",
  "update-beat-description",
  "set-beat-kind",
  "set-beat-learning-goals",
]);

export function onRefusedBeatEdit(): () => void {
  return onCourseEditorRefusal(({ kind, message, event }) => {
    if (event === null || !BEAT_EDITS.has(event.type)) return;
    if ("beatId" in event && "expectedRev" in event) {
      beatRevs.release(event.beatId, event.expectedRev);
    }
    if (kind === "stale-write") toastStaleWrite(message);
  });
}

export function onRefusedBeatText(
  beatId: string,
  field: "title" | "description",
  reopen: (text: string) => void
): () => void {
  return onCourseEditorRefusal(({ kind, event }) => {
    if (kind !== "stale-write" || event === null) return;
    if (
      field === "title" &&
      event.type === "rename-beat" &&
      event.beatId === beatId
    ) {
      reopen(event.title);
    }
    if (
      field === "description" &&
      event.type === "update-beat-description" &&
      event.beatId === beatId
    ) {
      reopen(event.description);
    }
  });
}
