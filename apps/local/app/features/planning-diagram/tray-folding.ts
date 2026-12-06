import { atom, type Signal } from "tldraw";
import { readStored, writeStored } from "@/hooks/use-local-storage";

export type TrayFolding = {
  folded: Signal<ReadonlySet<string>>;
  toggle: (sectionId: string) => void;
  foldAll: (sectionIds: readonly string[]) => void;
  unfoldAll: () => void;
};

export const NO_LESSON_GROUP = "no-lesson";

const foldKey = (courseId: string) =>
  `planning-diagram:${courseId}:tray-folded`;

function readFolded(key: string): ReadonlySet<string> {
  try {
    const parsed: unknown = JSON.parse(readStored(key) ?? "[]");
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === "string")
        : []
    );
  } catch {
    return new Set();
  }
}

export function createTrayFolding(courseId: string): TrayFolding {
  const key = foldKey(courseId);
  const folded = atom("planning-diagram: tray folding", readFolded(key));
  const set = (next: ReadonlySet<string>) => {
    folded.set(next);
    writeStored(key, JSON.stringify([...next]));
  };
  return {
    folded,
    toggle: (sectionId) => {
      const next = new Set(folded.get());
      if (!next.delete(sectionId)) next.add(sectionId);
      set(next);
    },
    foldAll: (sectionIds) => set(new Set(sectionIds)),
    unfoldAll: () => set(new Set()),
  };
}
