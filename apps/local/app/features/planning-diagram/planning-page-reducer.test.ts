import { describe, expect, it } from "vitest";
import { ReducerTester } from "@/test-utils/reducer-tester";
import {
  LESSON_NOT_SAVED,
  createInitialPlanningPageState,
  planningPageReducer,
} from "./planning-page-reducer";

const tester = () =>
  new ReducerTester(planningPageReducer, createInitialPlanningPageState());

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
