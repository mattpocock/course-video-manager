import { page } from "@vitest/browser/context";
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

export async function pickUp(title: string) {
  const grip = inTray()
    .getByRole("button", { name: `Drag ${title}`, exact: true })
    .element();
  const start = centre(grip);
  pointerAt("pointerdown", grip, start);
  pointerAt("pointermove", document, { x: start.x, y: start.y + 10 });
  await nextFrame();
  await nextFrame();
  const moveTo = async (at: { x: number; y: number }) => {
    pointerAt("pointermove", document, { x: at.x, y: (start.y + at.y) / 2 });
    await nextFrame();
    pointerAt("pointermove", document, at);
    await nextFrame();
    await nextFrame();
    return at;
  };
  let last = start;
  return {
    async over(other: string, side: "before" | "after") {
      const target = centre(lessonRegion(other));
      const shift = side === "before" ? -4 : 4;
      last = await moveTo({ x: start.x, y: target.y + shift });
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
