import { page } from "@vitest/browser/context";
import { expect } from "vitest";
import { nextFrame } from "./planning-canvas-harness";

const inTray = () => page.getByRole("complementary");

const pointerAt = (
  type: "pointerdown" | "pointermove" | "pointerup",
  target: EventTarget,
  at: { x: number; y: number }
) =>
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: at.x,
      clientY: at.y,
      isPrimary: true,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      pointerId: 1,
      pointerType: "mouse",
    })
  );

const centre = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

const lessonRegion = (title: string) =>
  inTray().getByRole("region", { name: title, exact: true }).element();

const dropLine = () =>
  inTray().getByRole("separator", { name: "Drop here" }).query();

const lineIsBefore = () =>
  dropLine()?.nextElementSibling?.getAttribute("aria-label") ?? "nothing";

type Side = "before" | "after";

const SETTLED_FRAMES = 3;
const NUDGE_PX = 3;
const MOST_NUDGES = 30;

const lineSettled = async () => {
  let seen = lineIsBefore();
  let still = 0;
  while (still < SETTLED_FRAMES) {
    await nextFrame();
    const now = lineIsBefore();
    still = now === seen ? still + 1 : 0;
    seen = now;
  }
};

const nudgeTowards = (side: Side, title: string) => {
  const line = dropLine();
  const row = lessonRegion(title);
  const wanted =
    side === "before" ? row.previousElementSibling : row.nextElementSibling;
  if (line === null) return 0;
  if (line === wanted) return null;
  const lineAboveRow =
    (line.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) !==
    0;
  return lineAboveRow ? NUDGE_PX : -NUDGE_PX;
};

export async function pickUp(title: string) {
  const grip = inTray()
    .getByRole("button", { name: `Drag ${title}`, exact: true })
    .element();
  const start = centre(grip);
  pointerAt("pointerdown", grip, start);
  pointerAt("pointermove", document, { x: start.x, y: start.y + 10 });
  await expect
    .poll(() => document.querySelector("[data-tray-lesson-overlay]"))
    .not.toBeNull();
  const moveTo = async (at: { x: number; y: number }) => {
    pointerAt("pointermove", document, { x: at.x, y: (start.y + at.y) / 2 });
    await nextFrame();
    pointerAt("pointermove", document, at);
    await lineSettled();
    return at;
  };
  let last = start;
  return {
    async over(other: string, side: Side) {
      const target = centre(lessonRegion(other));
      last = await moveTo({
        x: start.x,
        y: target.y + (side === "before" ? -4 : 4),
      });
      for (let nudges = 0; nudges < MOST_NUDGES; nudges++) {
        const step = nudgeTowards(side, other);
        if (step === null) return;
        last = { x: last.x, y: last.y + step };
        pointerAt("pointermove", document, last);
        await lineSettled();
      }
      throw new Error(
        `the drop line never showed ${side} ${other}: it is before ${lineIsBefore()}`
      );
    },
    async to(at: { x: number; y: number }) {
      last = await moveTo(at);
    },
    async drop() {
      pointerAt("pointerup", document, last);
      await nextFrame();
      await nextFrame();
    },
  };
}
