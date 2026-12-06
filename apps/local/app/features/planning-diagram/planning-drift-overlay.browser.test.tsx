import { describe, expect, it } from "vitest";
import { createInMemoryPlanningStore } from "@/packages/planning-diagram/store";
import {
  editor,
  mountPlanningCanvas,
  nextFrame,
  nextId,
  openDiagramOn,
  seed,
} from "./planning-canvas-harness";

mountPlanningCanvas();

const pill = (label: string) => {
  const found = [...document.querySelectorAll("button, span")].find(
    (el): el is HTMLElement =>
      el instanceof HTMLElement && el.textContent?.trim() === label
  );
  if (!found) throw new Error(`no pill "${label}"`);
  return found;
};

const isOneLine = (el: HTMLElement) => {
  const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
  return el.offsetHeight < lineHeight * 2;
};

describe("the pills on drifted arrows", () => {
  it.each([1, 0.5])("keep each label on one line at zoom %s", async (zoom) => {
    const store = await openDiagramOn(
      createInMemoryPlanningStore(seed, { newId: nextId })
    );
    store.addDependency({ prerequisiteId: "b", dependentId: "c" });
    store.removeDependency({ prerequisiteId: "a", dependentId: "b" });
    editor.setCamera({ ...editor.getCamera(), z: zoom });
    await nextFrame();
    await nextFrame();

    for (const label of [
      "Add arrow",
      "Dependency deleted",
      "Remove",
      "Restore",
    ]) {
      expect(isOneLine(pill(label)), label).toBe(true);
    }
  });
});
