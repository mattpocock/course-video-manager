import { describe, expect, it } from "vitest";
import { createShapeId } from "tldraw";
import { ReducerTester } from "@/test-utils/reducer-tester";
import {
  createInitialPlanningPageState,
  planningPageReducer,
} from "./planning-page-reducer";
import type { PlanningDeleteRequest } from "./planning-runtime";

const shape = (id: string) => createShapeId(id);

const request = (
  via: PlanningDeleteRequest["via"],
  ids: string[],
  goals = ids.map((id) => ({ goalId: id, title: `Goal ${id}` }))
): PlanningDeleteRequest => ({ shapeIds: ids.map(shape), goals, via });

const tester = () =>
  new ReducerTester(planningPageReducer, createInitialPlanningPageState());

describe("deleting boxes", () => {
  it("deletes at once when no live goal would go with them", () => {
    const t = tester().send({
      type: "delete-requested",
      request: request("delete", ["note"], []),
    });

    expect(t.getState().deleteRequest).toBeNull();
    expect(t.getEffects()).toEqual([
      {
        type: "run-delete-action",
        action: "delete",
        request: request("delete", ["note"], []),
      },
    ]);
  });

  it("asks first when goals would be deleted, and deletes only on yes", () => {
    const t = tester().send({
      type: "delete-requested",
      request: request("delete", ["a"]),
    });
    expect(t.getEffects()).toEqual([]);
    expect(t.getState().deleteRequest).toEqual(request("delete", ["a"]));

    t.send({ type: "delete-confirmed" });

    expect(t.getState().deleteRequest).toBeNull();
    expect(t.getEffects()).toEqual([
      {
        type: "run-delete-action",
        action: "delete",
        request: request("delete", ["a"]),
      },
    ]);
  });

  it("by default sends the goals back to the tray instead of deleting them", () => {
    const t = tester()
      .send({ type: "delete-requested", request: request("delete", ["a"]) })
      .send({ type: "unplace-chosen" });

    expect(t.getState().deleteRequest).toBeNull();
    expect(t.getEffects()).toEqual([
      { type: "unplace-shapes", request: request("delete", ["a"]) },
    ]);
  });

  it("deletes nothing when the author says no", () => {
    const t = tester()
      .send({ type: "delete-requested", request: request("delete", ["a"]) })
      .send({ type: "delete-cancelled" });

    expect(t.getState().deleteRequest).toBeNull();
    expect(t.getEffects()).toEqual([]);
  });

  it("gathers the boxes one eraser stroke crossed into one question", () => {
    const t = tester()
      .send({ type: "delete-requested", request: request("erase", ["a"]) })
      .send({ type: "delete-requested", request: request("erase", ["b"]) });

    expect(t.getState().deleteRequest).toEqual(request("erase", ["a", "b"]));
  });
});

describe("deleting a goal from the Unplaced goals tray", () => {
  const trayRequest: PlanningDeleteRequest = {
    via: "tray",
    shapeIds: [],
    goals: [{ goalId: "a", title: "Goal a" }],
  };

  it("asks first, then deletes the unplaced goals on yes", () => {
    const t = tester().send({ type: "delete-requested", request: trayRequest });
    expect(t.getEffects()).toEqual([]);

    t.send({ type: "delete-confirmed" });

    expect(t.getState().deleteRequest).toBeNull();
    expect(t.getEffects()).toEqual([
      { type: "delete-unplaced-goals", request: trayRequest },
    ]);
  });

  it("has no box to remove from the diagram, so that choice does nothing", () => {
    const t = tester()
      .send({ type: "delete-requested", request: trayRequest })
      .send({ type: "unplace-chosen" });

    expect(t.getState().deleteRequest).toEqual(trayRequest);
    expect(t.getEffects()).toEqual([]);
  });
});

describe("the dev panel", () => {
  it("keeps the latest simulated agent edits, newest first", () => {
    const t = tester();
    for (let i = 1; i <= 10; i++) {
      t.send({ type: "agent-edit-simulated", description: `edit ${i}`, id: i });
    }

    const activity = t.getState().agentActivity;
    expect(activity).toHaveLength(8);
    expect(activity[0]).toEqual({ id: 10, description: "edit 10" });
  });
});
