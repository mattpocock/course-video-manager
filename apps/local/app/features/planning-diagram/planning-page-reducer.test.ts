import { describe, expect, it } from "vitest";
import { createShapeId } from "tldraw";
import { ReducerTester } from "@/test-utils/reducer-tester";
import {
  LESSON_NOT_SAVED,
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

describe("adding a Video to a Lesson", () => {
  const opened = () =>
    tester().send({
      type: "add-video-requested",
      lessonId: "lesson-1",
      title: "Problem",
      lessonSaved: true,
    });

  it("waits for a Lesson made on this page to be saved before it opens", () => {
    const t = tester().send({
      type: "add-video-requested",
      lessonId: "local-lesson",
      title: "Problem",
      lessonSaved: false,
    });

    expect(t.getState().addVideo).toBeNull();
    expect(t.getEffects()).toEqual([
      { type: "toast-add-video-refused", message: LESSON_NOT_SAVED },
    ]);
  });

  it("opens on the Lesson with its next Video name, saving nothing yet", () => {
    const t = opened();

    expect(t.getState().addVideo).toEqual({
      lessonId: "lesson-1",
      title: "Problem",
      saving: false,
    });
    expect(t.getEffects()).toEqual([]);
  });

  it("saves the trimmed title to that Lesson once, then closes when it's saved", () => {
    const t = opened()
      .send({ type: "add-video-confirmed", title: "  Explainer  " })
      .send({ type: "add-video-confirmed", title: "Explainer" });

    expect(t.getEffects()).toEqual([
      { type: "add-video", lessonId: "lesson-1", title: "Explainer" },
    ]);
    expect(t.getState().addVideo?.saving).toBe(true);

    const video = { id: "video-1", title: "Explainer" };
    t.send({ type: "add-video-saved", lessonId: "lesson-1", video });

    expect(t.getState().addVideo).toBeNull();
    expect(t.getEffects()).toContainEqual({
      type: "show-added-video",
      lessonId: "lesson-1",
      video,
    });
  });

  it("saves nothing for a blank title", () => {
    const t = opened().send({ type: "add-video-confirmed", title: "   " });

    expect(t.getEffects()).toEqual([]);
    expect(t.getState().addVideo?.saving).toBe(false);
  });

  it("says why and stays open, ready to try again, when the Lesson refuses the title", () => {
    const t = opened()
      .send({ type: "add-video-confirmed", title: "Problem" })
      .send({ type: "add-video-refused", message: "Title taken" });

    expect(t.getState().addVideo).toEqual({
      lessonId: "lesson-1",
      title: "Problem",
      saving: false,
    });
    expect(t.getEffects()).toContainEqual({
      type: "toast-add-video-refused",
      message: "Title taken",
    });
  });

  it("shows the error and stays open when the save fails", () => {
    const error = new Error("offline");
    const t = opened()
      .send({ type: "add-video-confirmed", title: "Problem" })
      .send({ type: "add-video-failed", error });

    expect(t.getState().addVideo?.saving).toBe(false);
    expect(t.getEffects()).toContainEqual({
      type: "toast-add-video-failed",
      error,
    });
  });

  it("closes on cancel, but not while a save is on its way", () => {
    const saving = opened()
      .send({ type: "add-video-confirmed", title: "Problem" })
      .send({ type: "add-video-cancelled" });
    expect(saving.getState().addVideo?.saving).toBe(true);

    const idle = opened().send({ type: "add-video-cancelled" });
    expect(idle.getState().addVideo).toBeNull();
  });
});
