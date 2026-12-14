import { describe, expect, it } from "vitest";
import { makeVideoEditorReducer } from "./video-state-reducer";
import type { videoStateReducer } from "./video-state-reducer";
import type { FrontendId } from "./clip-state-reducer";
import { ReducerTester } from "@/test-utils/reducer-tester";

const createInitialState = (
  overrides: Partial<videoStateReducer.State> = {}
): videoStateReducer.State => ({
  clipIdsPreloaded: new Set(),
  runningState: "paused",
  currentClipId: undefined,
  currentTimeInClip: 0,
  playheadRestarts: 0,
  selectedClipsSet: new Set(),
  playbackRate: 1,
  showLastFrameOfVideo: false,
  scrubSeekTime: undefined,
  replay: true,
  ...overrides,
});

const brand = <T extends string>(s: string): T => s as T;
const id = (s: string) => brand<FrontendId>(s);

const chA = id("chapter-a");
const c1 = id("clip-1");
const m1 = id("mockup-1");
const m2 = id("mockup-2");
const c2 = id("clip-2");
const chB = id("chapter-b");
const m3 = id("mockup-3");

const partFilmed = () =>
  makeVideoEditorReducer(
    [chA, c1, m1, m2, c2, chB, m3],
    [c1, c2],
    [m1, m2, m3]
  );

describe("videoStateReducer: playing Clip Mockups", () => {
  it("playing from a Clip runs on through the Mockups after it and back to a Clip", () => {
    const tester = new ReducerTester(
      partFilmed(),
      createInitialState({
        currentClipId: c1,
        runningState: "playing",
        selectedClipsSet: new Set([c1]),
      })
    );

    tester.send({ type: "clip-finished" });
    expect(tester.getState()).toMatchObject({
      currentClipId: m1,
      runningState: "playing",
    });

    tester.send({ type: "clip-finished" });
    expect(tester.getState().currentClipId).toBe(m2);

    tester.send({ type: "clip-finished" });
    expect(tester.getState()).toMatchObject({
      currentClipId: c2,
      runningState: "playing",
    });

    tester.send({ type: "clip-finished" });
    expect(tester.getState().currentClipId).toBe(m3);
    tester.send({ type: "clip-finished" });
    expect(tester.getState()).toMatchObject({
      currentClipId: m3,
      runningState: "paused",
    });
  });

  it("the selection follows playback when it was on the item that finished", () => {
    const tester = new ReducerTester(
      partFilmed(),
      createInitialState({
        currentClipId: c1,
        runningState: "playing",
        selectedClipsSet: new Set([c1]),
      })
    );

    tester.send({ type: "clip-finished" });
    expect(tester.getState().selectedClipsSet).toEqual(new Set([m1]));
    tester.send({ type: "clip-finished" }).send({ type: "clip-finished" });
    expect(tester.getState().selectedClipsSet).toEqual(new Set([c2]));
  });

  it("a selection of several items stays put while playback moves on", () => {
    const tester = new ReducerTester(
      partFilmed(),
      createInitialState({
        currentClipId: c1,
        runningState: "playing",
        selectedClipsSet: new Set([c1, c2]),
      })
    );

    tester.send({ type: "clip-finished" });
    expect(tester.getState().selectedClipsSet).toEqual(new Set([c1, c2]));
  });

  it("the Clip after a playing Mockup is preloaded before the Mockup ends", () => {
    const tester = new ReducerTester(
      partFilmed(),
      createInitialState({ currentClipId: c1, runningState: "playing" })
    );

    tester.send({ type: "clip-finished" });
    expect(tester.getState().clipIdsPreloaded.has(c2)).toBe(true);
  });

  it("RETURN on a selected Mockup plays that Mockup, not the next Clip", () => {
    const tester = new ReducerTester(
      partFilmed(),
      createInitialState({
        currentClipId: c1,
        selectedClipsSet: new Set([m2]),
      })
    );

    tester.send({ type: "press-return" });
    expect(tester.getState()).toMatchObject({
      currentClipId: m2,
      runningState: "playing",
      selectedClipsSet: new Set([m2]),
    });

    tester.send({ type: "press-return" });
    expect(tester.getState()).toMatchObject({
      currentClipId: m2,
      runningState: "paused",
    });
  });

  it("a second click on a selected Mockup plays it, as on a Clip", () => {
    const tester = new ReducerTester(
      partFilmed(),
      createInitialState({ currentClipId: c1 })
    );
    const click = {
      type: "click-clip",
      clipId: m1,
      ctrlKey: false,
      shiftKey: false,
    } as const;

    tester.send(click);
    expect(tester.getState()).toMatchObject({
      currentClipId: c1,
      runningState: "paused",
    });
    tester.send(click);
    expect(tester.getState()).toMatchObject({
      currentClipId: m1,
      runningState: "playing",
    });
  });

  it("RETURN on a Chapter that opens on a Mockup plays from that Mockup", () => {
    const tester = new ReducerTester(
      partFilmed(),
      createInitialState({ selectedClipsSet: new Set([chB]) })
    );

    tester.send({ type: "press-return" });
    expect(tester.getState()).toMatchObject({
      currentClipId: m3,
      runningState: "playing",
    });

    tester.send({ type: "play-from-chapter", chapterId: chB });
    expect(tester.getState().currentClipId).toBe(m3);
  });

  it("a playing Mockup keeps playing when the timeline still holds it, and stops when it leaves", () => {
    const tester = new ReducerTester(
      partFilmed(),
      createInitialState({ currentClipId: m1, runningState: "playing" })
    );

    tester.send({ type: "timeline-clips-changed", clipIds: [c1, m1, c2] });
    expect(tester.getState()).toMatchObject({
      currentClipId: m1,
      runningState: "playing",
    });

    tester.send({ type: "timeline-clips-changed", clipIds: [c1, c2] });
    expect(tester.getState()).toMatchObject({
      currentClipId: undefined,
      runningState: "paused",
    });
  });

  it.each([
    { name: "a Mockup selects the Mockup after it", gone: m1, next: m2 },
    { name: "a Mockup selects the Clip after it", gone: m2, next: c2 },
    { name: "the last Mockup selects the Clip before it", gone: m3, next: c2 },
    { name: "a Clip selects the Mockup after it", gone: c1, next: m1 },
  ])("deleting $name", ({ gone, next }) => {
    const state = createInitialState({
      currentClipId: gone,
      runningState: "playing",
      selectedClipsSet: new Set([gone]),
    });

    const byKey = new ReducerTester(partFilmed(), state);
    byKey.send({ type: "press-delete" });
    expect(byKey.getState()).toMatchObject({
      currentClipId: next,
      runningState: "paused",
      selectedClipsSet: new Set([next]),
    });

    const byMenu = new ReducerTester(partFilmed(), state);
    byMenu.send({ type: "delete-clip", clipId: gone });
    expect(byMenu.getState()).toMatchObject({
      runningState: "paused",
      selectedClipsSet: new Set([next]),
    });
  });
});
