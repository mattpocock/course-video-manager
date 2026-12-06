import { atom, type Signal } from "tldraw";
import { readStored, writeStored } from "@/hooks/use-local-storage";

export type DescriptionVisibility = {
  shown: Signal<boolean>;
  toggle: () => void;
};

const hiddenKey = (courseId: string) =>
  `planning-diagram:${courseId}:descriptions-hidden`;

export function createDescriptionVisibility(
  courseId?: string
): DescriptionVisibility {
  const key = courseId === undefined ? null : hiddenKey(courseId);
  const shown = atom(
    "planning-diagram: descriptions shown",
    key === null || readStored(key) !== "true"
  );
  return {
    shown,
    toggle: () => {
      const next = !shown.get();
      shown.set(next);
      if (key !== null) writeStored(key, next ? "false" : "true");
    },
  };
}
