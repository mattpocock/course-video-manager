import { describe, expect, it } from "vitest";
import type { AnimaticNeighbours } from "@/features/animatic/animatic-course-walk";
import { ReducerTester } from "@/test-utils/reducer-tester";
import type { FrontendId } from "../clip-state-reducer";
import {
  makeVideoEditorReducer,
  type videoStateReducer,
} from "../video-state-reducer";

const brand = <T extends string>(s: string): T => s as T;
const id = (s: string) => brand<FrontendId>(s);

const chA = id("chapter-a");
const m1 = id("mockup-1");
const c1 = id("clip-1");
const chB = id("chapter-b");
const m2 = id("mockup-2");

const ITEMS = [chA, m1, c1, chB, m2];

const neighbours: AnimaticNeighbours = {
  previousVideoId: "previous",
  nextVideoId: "next",
  sectionStartVideoId: "section-start",
  previousSectionVideoId: "previous-section",
  nextSectionVideoId: "next-section",
};

const state = (
  overrides: Partial<videoStateReducer.State> = {}
): videoStateReducer.State => ({
  clipIdsPreloaded: new Set(),
  runningState: "paused",
  currentClipId: m1,
  currentTimeInClip: 0,
  playheadRestarts: 0,
  selectedClipsSet: new Set(),
  playbackRate: 1,
  showLastFrameOfVideo: false,
  scrubSeekTime: undefined,
  replay: true,
  ...overrides,
});

const reviewing = (
  overrides: Partial<videoStateReducer.State> = {},
  around: AnimaticNeighbours | null = neighbours
) =>
  new ReducerTester(
    makeVideoEditorReducer(ITEMS, [c1], [m1, m2], around),
    state(overrides)
  );

const playing = (
  currentClipId: FrontendId,
  currentTimeInClip = 0
): Partial<videoStateReducer.State> => ({
  currentClipId,
  currentTimeInClip,
  runningState: "playing",
  selectedClipsSet: new Set([currentClipId]),
});

describe("RIGHT and LEFT while reviewing a Section", () => {
  it("step the playhead through Clips and Clip Mockups, over Chapters, still playing", () => {
    const tester = reviewing(playing(m1, 2));

    tester.send({ type: "press-arrow-right" });
    expect(tester.getState()).toMatchObject({
      currentClipId: c1,
      currentTimeInClip: 0,
      runningState: "playing",
      selectedClipsSet: new Set([c1]),
    });

    tester.send({ type: "press-arrow-right" });
    expect(tester.getState().currentClipId).toBe(m2);

    tester.send({ type: "press-arrow-left" });
    expect(tester.getState().currentClipId).toBe(c1);
  });

  it("stay paused when paused, and step from the item the author selected", () => {
    const tester = reviewing({ selectedClipsSet: new Set([chB]) });

    tester.send({ type: "press-arrow-right" });
    expect(tester.getState()).toMatchObject({
      currentClipId: m2,
      runningState: "paused",
    });

    tester.send({
      type: "click-clip",
      clipId: chB,
      ctrlKey: false,
      shiftKey: false,
    });
    tester.send({ type: "press-arrow-left" });
    expect(tester.getState().currentClipId).toBe(c1);
  });

  it("RIGHT off the last item opens the next Video at its start", () => {
    const tester = reviewing(playing(m2, 1.5));
    tester.send({ type: "press-arrow-right" });
    expect(tester.getExec()).toHaveBeenCalledWith({
      type: "open-course-video",
      videoId: "next",
      start: "first",
    });
    expect(tester.getState().currentClipId).toBe(m2);
  });

  it("holds at the end of the Course", () => {
    const tester = reviewing(playing(m2), {
      ...neighbours,
      nextVideoId: null,
    });
    tester.send({ type: "press-arrow-right" });
    expect(tester.getExec()).not.toHaveBeenCalled();
  });

  it("LEFT in the first second of the first item opens the previous Video at its end", () => {
    const tester = reviewing(playing(m1, 0.9));
    tester.send({ type: "press-arrow-left" });
    expect(tester.getExec()).toHaveBeenCalledWith({
      type: "open-course-video",
      videoId: "previous",
      start: "last",
    });
  });

  it("LEFT past that second starts the first item again", () => {
    const tester = reviewing(playing(m1, 1.2));
    tester.send({ type: "press-arrow-left" });
    expect(tester.getExec()).not.toHaveBeenCalled();
    expect(tester.getState()).toMatchObject({
      currentClipId: m1,
      currentTimeInClip: 0,
      playheadRestarts: 1,
      runningState: "playing",
    });
  });

  it("CTRL walks by Section", () => {
    const tester = reviewing(playing(c1));
    tester.send({ type: "press-ctrl-arrow-right" });
    expect(tester.getExec()).toHaveBeenLastCalledWith({
      type: "open-course-video",
      videoId: "next-section",
      start: "first",
    });
    tester.send({ type: "press-ctrl-arrow-left" });
    expect(tester.getExec()).toHaveBeenLastCalledWith({
      type: "open-course-video",
      videoId: "section-start",
      start: "first",
    });
  });
});

describe("RIGHT and LEFT while Filming", () => {
  it.each(["press-arrow-right", "press-ctrl-arrow-right"] as const)(
    "%s moves the selection, never the playhead or the Video",
    (type) => {
      const tester = reviewing(playing(c1), null);

      tester.send({ type });
      tester.send({ type });
      tester.send({ type });

      expect(tester.getState()).toMatchObject({
        currentClipId: c1,
        selectedClipsSet: new Set([m2]),
      });
      expect(tester.getExec()).not.toHaveBeenCalled();
    }
  );
});

describe("the playback rate", () => {
  it("is remembered when chosen while reviewing, by the menu or by L", () => {
    const tester = reviewing();
    tester.send({ type: "playback-rate-chosen", playbackRate: 2.5 });
    expect(tester.getState().playbackRate).toBe(2.5);
    expect(tester.getExec()).toHaveBeenLastCalledWith({
      type: "remember-playback-rate",
      playbackRate: 2.5,
    });
    tester.send({ type: "press-l" });
    expect(tester.getExec()).toHaveBeenLastCalledWith({
      type: "remember-playback-rate",
      playbackRate: 2,
    });
  });

  it("L while Filming does not change the remembered rate", () => {
    const tester = reviewing({}, null);
    tester.send({ type: "press-l" });
    expect(tester.getState().playbackRate).toBe(2);
    expect(tester.getExec()).not.toHaveBeenCalled();
  });

  it("turning Filming on goes back to 1x, and off to the remembered rate", () => {
    const tester = reviewing({ playbackRate: 2.5 });
    tester.send({
      type: "filming-toggled",
      filming: true,
      rememberedPlaybackRate: 2.5,
    });
    expect(tester.getState().playbackRate).toBe(1);
    tester.send({
      type: "filming-toggled",
      filming: false,
      rememberedPlaybackRate: 2.5,
    });
    expect(tester.getState().playbackRate).toBe(2.5);
  });
});

describe("opening a Video to review", () => {
  const open = (start: "first" | "last" | null) => {
    const tester = reviewing({ currentClipId: c1 });
    tester.send({
      type: "section-review-opened",
      start,
      rememberedPlaybackRate: 2.5,
    });
    return tester.getState();
  };

  it("plays from the first item when the walk came forwards", () => {
    expect(open("first")).toMatchObject({
      currentClipId: m1,
      runningState: "playing",
      selectedClipsSet: new Set([m1]),
      clipIdsPreloaded: new Set([c1]),
      playbackRate: 2.5,
    });
  });

  it("plays from the last item when the walk came backwards", () => {
    expect(open("last")).toMatchObject({
      currentClipId: m2,
      runningState: "playing",
    });
  });

  it("waits on the first item, paused, when opened any other way", () => {
    expect(open(null)).toMatchObject({
      currentClipId: m1,
      runningState: "paused",
      selectedClipsSet: new Set(),
      playbackRate: 2.5,
    });
  });
});
