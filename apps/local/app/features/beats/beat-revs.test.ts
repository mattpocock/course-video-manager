import { describe, expect, it } from "vitest";
import { createBeatRevs } from "./beat-revs";

describe("beatRevs", () => {
  it("sends a first save at the Rev on screen", () => {
    const revs = createBeatRevs();

    expect(revs.claim({ id: "b", rev: 3 })).toBe(3);
  });

  it("sends a second quick save at the Rev the first will land at", () => {
    const revs = createBeatRevs();
    revs.claim({ id: "b", rev: 3 });

    expect(revs.claim({ id: "b", rev: 3 })).toBe(4);
    expect(revs.claim({ id: "b", rev: 3 })).toBe(5);
  });

  it("agrees with a screen that already shows the next Rev", () => {
    const revs = createBeatRevs();
    revs.claim({ id: "b", rev: 3 });

    expect(revs.claim({ id: "b", rev: 4 })).toBe(4);
  });

  it("sends a Rev newer than its own at that Rev", () => {
    const revs = createBeatRevs();
    revs.claim({ id: "b", rev: 3 });

    expect(revs.claim({ id: "b", rev: 9 })).toBe(9);
  });

  it("forgets a refused save, so the next one is sent at the Rev on screen", () => {
    const revs = createBeatRevs();
    revs.claim({ id: "b", rev: 3 });

    revs.release("b", 3);

    expect(revs.claim({ id: "b", rev: 3 })).toBe(3);
  });

  it("keeps each Beat's Revs apart", () => {
    const revs = createBeatRevs();
    revs.claim({ id: "a", rev: 3 });

    expect(revs.claim({ id: "b", rev: 3 })).toBe(3);
  });
});
