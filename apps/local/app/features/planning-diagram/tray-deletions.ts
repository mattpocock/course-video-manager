import type { Editor, TLDocument } from "tldraw";
import type { PlanningGoal } from "@/packages/planning-diagram/store";

const META_KEY = "trayDeletion";

export interface TrayDeletion {
  step: number;
  goals: PlanningGoal[];
}

const isGoal = (value: unknown): value is PlanningGoal =>
  typeof value === "object" &&
  value !== null &&
  "id" in value &&
  typeof value.id === "string" &&
  "sectionId" in value &&
  typeof value.sectionId === "string" &&
  "title" in value &&
  typeof value.title === "string" &&
  "priority" in value &&
  typeof value.priority === "number";

export function readTrayDeletion(document: TLDocument): TrayDeletion {
  const stored = document.meta[META_KEY];
  if (typeof stored !== "object" || stored === null) {
    return { step: 0, goals: [] };
  }
  const step =
    "step" in stored && typeof stored.step === "number" ? stored.step : 0;
  const goals =
    "goals" in stored && Array.isArray(stored.goals)
      ? stored.goals.flatMap((goal: unknown) => (isGoal(goal) ? [goal] : []))
      : [];
  return { step, goals };
}

export function writeTrayDeletion(
  editor: Editor,
  goals: readonly PlanningGoal[]
) {
  const document = editor.getDocumentSettings();
  const { step } = readTrayDeletion(document);
  editor.store.put([
    {
      ...document,
      meta: {
        ...document.meta,
        [META_KEY]: {
          step: step + 1,
          goals: goals.map(({ id, sectionId, title, priority }) => ({
            id,
            sectionId,
            title,
            priority,
          })),
        },
      },
    },
  ]);
}

export function trayDeletionReplay(
  before: TLDocument,
  after: TLDocument
): { restore: PlanningGoal[] } | { delete: PlanningGoal[] } | null {
  const prev = readTrayDeletion(before);
  const next = readTrayDeletion(after);
  if (next.step < prev.step) return { restore: prev.goals };
  if (next.step > prev.step) return { delete: next.goals };
  return null;
}
