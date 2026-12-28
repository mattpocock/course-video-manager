import { describe, expect, it } from "vitest";
import {
  createDiagramLayoutStore,
  type LayoutWrite,
  type SavedLayoutRow,
} from "@/packages/planning-diagram/diagram-layout-store";

function fakeTimers() {
  const waiting = new Set<{ run: () => void }>();
  return {
    schedule(_ms: number, run: () => void) {
      const timer = { run };
      waiting.add(timer);
      return () => {
        waiting.delete(timer);
      };
    },
    elapse() {
      const due = [...waiting];
      waiting.clear();
      for (const timer of due) timer.run();
    },
  };
}

const goalA = { kind: "goal" as const, lineageId: "lineage-a", id: "a" };
const goalB = { kind: "goal" as const, lineageId: "lineage-b", id: "b" };
const lessonL = { kind: "lesson" as const, lineageId: "lineage-l", id: "l" };
const spot = (x: number, y: number) => ({ x, y, w: 260, h: 112 });

function openPage(saved: readonly SavedLayoutRow[]) {
  const writes: LayoutWrite[] = [];
  const failures: unknown[] = [];
  let answer: () => Promise<void> = () => Promise.resolve();
  const timers = fakeTimers();
  const diagramLayout = createDiagramLayoutStore({
    saved,
    database: {
      write(write) {
        writes.push(write);
        return answer();
      },
    },
    onFailed: (error) => failures.push(error),
    schedule: timers.schedule,
  });
  return {
    diagramLayout,
    writes,
    failures,
    timers,
    answerWith(next: () => Promise<void>) {
      answer = next;
    },
  };
}

describe("The Diagram Layout, saved one box at a time", () => {
  it("reads each box's spot and each Section's colour by Lineage", () => {
    const page = openPage([
      { kind: "goal", lineageId: "lineage-a", ...spot(10, 20) },
      { kind: "section", lineageId: "lineage-s", colour: "teal" },
    ]);

    expect(page.diagramLayout.spot("goal", "lineage-a")).toEqual(spot(10, 20));
    expect(page.diagramLayout.spot("lesson", "lineage-a")).toBeUndefined();
    expect(page.diagramLayout.colour("lineage-s")).toBe("teal");
  });

  it("saves a moved box once it is still, naming only that box by its row id", async () => {
    const page = openPage([]);

    page.diagramLayout.place(goalA, spot(1, 1));
    page.diagramLayout.place(goalA, spot(2, 2));
    expect(page.writes).toEqual([]);
    page.timers.elapse();
    await page.diagramLayout.settled();

    expect(page.writes).toEqual([
      { type: "place", kind: "goal", id: "a", spot: spot(2, 2) },
    ]);
    expect(page.diagramLayout.spot("goal", "lineage-a")).toEqual(spot(2, 2));
  });

  it("saves two boxes moved together as two rows", async () => {
    const page = openPage([]);

    page.diagramLayout.place(goalA, spot(1, 1));
    page.diagramLayout.place(lessonL, { x: 0, y: 0, w: 560, h: 320 });
    page.timers.elapse();
    await page.diagramLayout.settled();

    expect(page.writes).toHaveLength(2);
  });

  it("saves nothing for a box put back where it was saved", async () => {
    const page = openPage([
      { kind: "goal", lineageId: "lineage-a", ...spot(10, 20) },
    ]);

    page.diagramLayout.place(goalA, spot(10, 20));
    page.timers.elapse();
    await page.diagramLayout.settled();

    expect(page.writes).toEqual([]);
  });

  it("removes a box's position at once, dropping a move still waiting", async () => {
    const page = openPage([
      { kind: "goal", lineageId: "lineage-a", ...spot(10, 20) },
    ]);

    page.diagramLayout.place(goalA, spot(1, 1));
    page.diagramLayout.remove(goalA);
    page.timers.elapse();
    await page.diagramLayout.settled();

    expect(page.writes).toEqual([{ type: "remove", kind: "goal", id: "a" }]);
    expect(page.diagramLayout.spot("goal", "lineage-a")).toBeUndefined();
  });

  it("sends a waiting move when flushed (the page is being hidden)", async () => {
    const page = openPage([]);

    page.diagramLayout.place(goalA, spot(3, 4));
    page.diagramLayout.flush();
    await page.diagramLayout.settled();

    expect(page.writes).toEqual([
      { type: "place", kind: "goal", id: "a", spot: spot(3, 4) },
    ]);
  });

  it("saves a Section's colour by its row id, and tells listeners", async () => {
    const page = openPage([]);
    let told = 0;
    page.diagramLayout.subscribe(() => (told += 1));

    page.diagramLayout.setColour({ lineageId: "lineage-s", id: "s" }, "pink");
    await page.diagramLayout.settled();

    expect(page.writes).toEqual([
      { type: "colour", sectionId: "s", colour: "pink" },
    ]);
    expect(page.diagramLayout.colour("lineage-s")).toBe("pink");
    expect(told).toBe(1);
  });

  it("takes another writer's box from the database, but never one with a move of its own still on its way", async () => {
    const page = openPage([
      { kind: "goal", lineageId: "lineage-a", ...spot(0, 0) },
      { kind: "goal", lineageId: "lineage-b", ...spot(0, 0) },
    ]);
    let release = () => {};
    page.answerWith(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    let told = 0;
    page.diagramLayout.subscribe(() => (told += 1));

    page.diagramLayout.place(goalA, spot(50, 50));
    page.timers.elapse();
    page.diagramLayout.adoptDatabase([
      { kind: "goal", lineageId: "lineage-a", ...spot(0, 0) },
      { kind: "goal", lineageId: "lineage-b", ...spot(900, 900) },
    ]);

    expect(page.diagramLayout.spot("goal", "lineage-a")).toEqual(spot(50, 50));
    expect(page.diagramLayout.spot("goal", "lineage-b")).toEqual(
      spot(900, 900)
    );
    expect(told).toBe(1);
    await expect.poll(() => page.writes).toHaveLength(1);
    release();
    await page.diagramLayout.settled();
  });

  it("reads a goal arrow's bend by its two goals' Lineages, saves a new one at once, and a straight arrow removes it", async () => {
    const curved = { kind: "arc" as const, bend: 120, elbowMidPoint: 0.5 };
    const page = openPage([
      {
        kind: "bend",
        lineageId: "lineage-a",
        dependentLineageId: "lineage-b",
        look: curved,
      },
    ]);
    expect(page.diagramLayout.bend("lineage-a", "lineage-b")).toEqual(curved);
    expect(page.diagramLayout.bend("lineage-b", "lineage-a")).toBeUndefined();

    const elbow = { kind: "elbow" as const, bend: 0, elbowMidPoint: 0.25 };
    page.diagramLayout.setBend(
      { prerequisite: goalB, dependent: goalA },
      elbow
    );
    page.diagramLayout.setBend(
      { prerequisite: goalA, dependent: goalB },
      { kind: "arc", bend: 0, elbowMidPoint: 0.5 }
    );
    await page.diagramLayout.settled();

    expect(page.writes).toEqual([
      { type: "bend", prerequisiteId: "b", dependentId: "a", look: elbow },
      { type: "bend", prerequisiteId: "a", dependentId: "b", look: null },
    ]);
    expect(page.diagramLayout.bend("lineage-b", "lineage-a")).toEqual(elbow);
    expect(page.diagramLayout.bend("lineage-a", "lineage-b")).toBeUndefined();
  });

  it("takes another writer's bend from the database and tells listeners", () => {
    const page = openPage([]);
    let told = 0;
    page.diagramLayout.subscribe(() => told++);
    const look = { kind: "arc" as const, bend: -40, elbowMidPoint: 0.5 };

    page.diagramLayout.adoptDatabase([
      {
        kind: "bend",
        lineageId: "lineage-a",
        dependentLineageId: "lineage-b",
        look,
      },
    ]);

    expect(page.diagramLayout.bend("lineage-a", "lineage-b")).toEqual(look);
    expect(told).toBe(1);
    page.diagramLayout.adoptDatabase([]);
    expect(page.diagramLayout.bend("lineage-a", "lineage-b")).toBeUndefined();
  });

  it("keeps a move whose save failed, and reports it", async () => {
    const page = openPage([]);
    page.answerWith(() => Promise.reject(new Error("offline")));

    page.diagramLayout.place(goalB, spot(7, 7));
    page.timers.elapse();
    await page.diagramLayout.settled();

    expect(page.failures).toHaveLength(1);
    expect(page.diagramLayout.spot("goal", "lineage-b")).toEqual(spot(7, 7));
  });
});
