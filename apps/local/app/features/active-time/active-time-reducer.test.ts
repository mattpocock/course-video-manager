import { describe, expect, it } from "vitest";
import type { EffectsMap } from "use-effect-reducer";
import { createExec } from "@/hooks/effect-entity";
import {
  activeTimeReducer,
  createInitialActiveTimeState,
  spansToSend,
  type activeTimeReducer as tracker,
} from "./active-time-reducer";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const PAGE_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

type Flush = Extract<tracker.Effect, { type: "flush" }>;
type State = tracker.State;

const tab = (pathname = "/courses/c1") => {
  let state = createInitialActiveTimeState(PAGE_ID);
  let now = 0;
  const timers = new Map<
    object,
    { due: number; elapsed: "idle-elapsed" | "heartbeat-elapsed" }
  >();
  const flushes: Flush[] = [];
  const timer =
    (elapsed: "idle-elapsed" | "heartbeat-elapsed") =>
    (_state: State, effect: { ms: number }) => {
      const key = {};
      timers.set(key, { due: now + effect.ms, elapsed });
      return () => void timers.delete(key);
    };
  const handlers: EffectsMap<State, tracker.Action, tracker.Effect> = {
    "wait-for-idle": timer("idle-elapsed"),
    "wait-for-heartbeat": timer("heartbeat-elapsed"),
    flush: (_state, effect) => {
      flushes.push(effect);
    },
  };
  const send = (action: tracker.Action) => {
    const { exec, queued, stopped } = createExec(handlers);
    state = activeTimeReducer(state, action, exec);
    for (const entity of stopped) entity.stop();
    for (const entity of queued) entity.start(state, send);
  };
  const advance = (ms: number) => {
    const until = now + ms;
    for (;;) {
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.due <= until)
        .sort(([, a], [, b]) => a.due - b.due)[0];
      if (!due) break;
      const [key, fired] = due;
      timers.delete(key);
      now = fired.due;
      send({ type: fired.elapsed, at: now });
    }
    now = until;
  };
  const at = () => now;
  send({ type: "route-changed", pathname, route: pathname, at: now });
  send({ type: "window-focused", at: now });
  return {
    advance,
    focus: () => send({ type: "window-focused", at: at() }),
    leave: () => send({ type: "window-left", at: at() }),
    hide: () => send({ type: "page-hidden", at: at() }),
    interact: () => send({ type: "interacted", at: at() }),
    play: (playing: boolean) =>
      send({ type: "playback-changed", playing, at: at() }),
    go: (path: string, route = path) =>
      send({ type: "route-changed", pathname: path, route, at: at() }),
    film: (filming: boolean) =>
      send({ type: "filming-changed", filming, at: at() }),
    acknowledge: (flush: Flush) =>
      send({ type: "send-succeeded", spans: flush.spans }),
    flushes,
    lastFlush: () => {
      const last = flushes.at(-1);
      if (!last) throw new Error("nothing flushed");
      return last;
    },
    sentAgo: () => {
      const last = flushes.at(-1);
      if (!last) throw new Error("nothing flushed");
      return spansToSend(last).map(
        ({ activity, startedAgoMs, endedAgoMs }) => ({
          activity,
          startedAgoMs,
          endedAgoMs,
        })
      );
    },
  };
};

describe("Active Time in a CVM tab", () => {
  it("counts from the first interaction to the last, ending the stretch there after 2 idle minutes", () => {
    const t = tab();
    t.advance(10 * SECOND);
    t.interact();
    t.advance(90 * SECOND);
    t.interact();
    t.advance(2 * MINUTE);

    expect(t.sentAgo()).toEqual([
      {
        activity: "planning",
        startedAgoMs: 90 * SECOND + 2 * MINUTE,
        endedAgoMs: 2 * MINUTE,
      },
    ]);
  });

  it("counts nothing for a tab that is never interacted with", () => {
    const t = tab();
    t.advance(30 * MINUTE);
    t.leave();
    expect(t.flushes).toEqual([]);
  });

  it("ends the stretch the moment the window loses focus, and starts a new one on the next interaction after focus", () => {
    const t = tab();
    t.interact();
    t.advance(40 * SECOND);
    t.leave();
    expect(t.sentAgo()).toEqual([
      { activity: "planning", startedAgoMs: 40 * SECOND, endedAgoMs: 0 },
    ]);
    t.acknowledge(t.lastFlush());
    const flushedBeforeFocus = t.flushes.length;

    t.advance(5 * MINUTE);
    t.interact();
    t.advance(MINUTE);
    t.focus();
    t.advance(MINUTE);
    expect(t.flushes).toHaveLength(flushedBeforeFocus);
    t.interact();
    t.advance(20 * SECOND);
    t.leave();

    expect(t.sentAgo()).toEqual([
      { activity: "planning", startedAgoMs: 20 * SECOND, endedAgoMs: 0 },
    ]);
    expect(t.flushes[0]?.spans[0]?.id).not.toBe(t.lastFlush().spans[0]?.id);
  });

  it("re-sends an open stretch every 30 seconds, up to the last interaction, under the same id", () => {
    const t = tab();
    t.interact();
    t.advance(10 * SECOND);
    t.interact();
    t.advance(20 * SECOND);
    expect(t.sentAgo()).toEqual([
      {
        activity: "planning",
        startedAgoMs: 30 * SECOND,
        endedAgoMs: 20 * SECOND,
      },
    ]);
    t.acknowledge(t.lastFlush());
    t.interact();
    t.advance(30 * SECOND);

    expect(t.sentAgo()).toEqual([
      {
        activity: "planning",
        startedAgoMs: 60 * SECOND,
        endedAgoMs: 30 * SECOND,
      },
    ]);
    const [first, second] = t.flushes;
    expect(second?.spans[0]?.id).toBe(first?.spans[0]?.id);
  });

  it("keeps a span nobody acknowledged and sends it again with the next flush", () => {
    const t = tab();
    t.interact();
    t.advance(10 * SECOND);
    t.leave();
    t.focus();
    t.interact();
    t.advance(5 * SECOND);
    t.leave();

    expect(t.sentAgo()).toEqual([
      {
        activity: "planning",
        startedAgoMs: 15 * SECOND,
        endedAgoMs: 5 * SECOND,
      },
      { activity: "planning", startedAgoMs: 5 * SECOND, endedAgoMs: 0 },
    ]);

    t.acknowledge(t.lastFlush());
    t.leave();
    expect(t.flushes).toHaveLength(2);
  });

  it("counts a Clip or a Clip Mockup playing as interaction, however long, and idles from where it stopped", () => {
    const t = tab("/videos/v1/edit");
    t.play(true);
    t.advance(10 * MINUTE);
    t.play(false);
    t.advance(2 * MINUTE);

    expect(t.sentAgo()).toEqual([
      {
        activity: "video-review",
        startedAgoMs: 12 * MINUTE,
        endedAgoMs: 2 * MINUTE,
      },
    ]);
  });

  it("starts counting a focused tab when playback starts, without a click", () => {
    const t = tab("/videos/v1/edit");
    t.leave();
    t.play(true);
    t.advance(MINUTE);
    expect(t.flushes).toEqual([]);
    t.focus();
    t.advance(MINUTE);
    t.leave();

    expect(t.sentAgo()).toEqual([
      { activity: "video-review", startedAgoMs: MINUTE, endedAgoMs: 0 },
    ]);
  });

  it("closes the stretch on a move to another Activity and opens one for the new Activity", () => {
    const t = tab();
    t.interact();
    t.advance(MINUTE);
    t.interact();
    t.go("/courses/c1/sections/s1");
    t.advance(MINUTE);
    t.interact();

    t.go("/diagram-playground");
    expect(t.sentAgo()).toEqual([
      { activity: "planning", startedAgoMs: 2 * MINUTE, endedAgoMs: MINUTE },
      { activity: "planning", startedAgoMs: MINUTE, endedAgoMs: 0 },
    ]);
    t.acknowledge(t.lastFlush());
    t.advance(30 * SECOND);
    t.interact();
    t.go("/videos/v1/edit");
    expect(t.sentAgo()).toEqual([
      { activity: "diagramming", startedAgoMs: 30 * SECOND, endedAgoMs: 0 },
    ]);
    t.acknowledge(t.lastFlush());
    t.advance(10 * SECOND);
    t.go("/streaming");
    t.acknowledge(t.lastFlush());
    t.advance(10 * SECOND);
    t.go("/storage");
    expect(t.sentAgo()).toEqual([
      { activity: "filming", startedAgoMs: 10 * SECOND, endedAgoMs: 0 },
    ]);
    t.acknowledge(t.lastFlush());
    t.advance(10 * SECOND);
    t.leave();
    expect(t.sentAgo()).toEqual([
      { activity: "other", startedAgoMs: 10 * SECOND, endedAgoMs: 0 },
    ]);
  });

  it("counts the video editor as video review with Filming off, and as filming with it on", () => {
    const off = tab("/videos/v1/edit");
    off.interact();
    off.advance(MINUTE);
    off.leave();
    expect(off.sentAgo()).toEqual([
      { activity: "video-review", startedAgoMs: MINUTE, endedAgoMs: 0 },
    ]);

    const on = tab("/videos/v1/edit");
    on.film(true);
    on.interact();
    on.advance(MINUTE);
    on.leave();
    expect(on.sentAgo()).toEqual([
      { activity: "filming", startedAgoMs: MINUTE, endedAgoMs: 0 },
    ]);
  });

  it("splits the stretch where Filming is flipped, each side under its own Activity and id", () => {
    const t = tab("/videos/v1/edit");
    t.interact();
    t.advance(MINUTE);
    t.film(true);
    const [review] = spansToSend(t.lastFlush());
    expect(review).toMatchObject({
      activity: "video-review",
      videoId: "v1",
      startedAgoMs: MINUTE,
      endedAgoMs: 0,
    });
    t.acknowledge(t.lastFlush());

    t.advance(30 * SECOND);
    t.film(false);
    const [filming] = spansToSend(t.lastFlush());
    expect(filming).toMatchObject({
      activity: "filming",
      videoId: "v1",
      startedAgoMs: 30 * SECOND,
      endedAgoMs: 0,
    });
    expect(filming?.id).not.toBe(review?.id);
    t.acknowledge(t.lastFlush());

    t.advance(10 * SECOND);
    t.leave();
    expect(t.sentAgo()).toEqual([
      { activity: "video-review", startedAgoMs: 10 * SECOND, endedAgoMs: 0 },
    ]);
  });

  it("leaves a stretch on any other page alone when Filming is flipped", () => {
    const t = tab("/courses/c1");
    t.interact();
    t.advance(MINUTE);
    t.film(true);
    t.interact();
    t.advance(MINUTE);
    t.interact();
    t.leave();
    expect(t.sentAgo()).toEqual([
      { activity: "planning", startedAgoMs: 2 * MINUTE, endedAgoMs: 0 },
    ]);
    const ids = new Set(t.flushes.flatMap((f) => f.spans.map((s) => s.id)));
    expect(ids.size).toBe(1);
  });

  it("names each page's Activity", () => {
    const activityAt = (path: string) => {
      const t = tab(path);
      t.interact();
      t.advance(SECOND);
      t.leave();
      return t.flushes[0]?.spans[0]?.activity ?? null;
    };

    expect(activityAt("/courses/c1")).toBe("planning");
    expect(activityAt("/courses/c1/planning")).toBe("planning");
    expect(activityAt("/courses/c1/archived-lessons")).toBe("planning");
    expect(activityAt("/pitches")).toBe("planning");
    expect(activityAt("/pitches/p1")).toBe("planning");
    expect(activityAt("/videos/v1/edit")).toBe("video-review");
    expect(activityAt("/streaming/v1")).toBe("filming");
    expect(activityAt("/av-calibration")).toBe("filming");
    expect(activityAt("/")).toBe("other");
    expect(activityAt("/courses/c1/publish")).toBe("other");
    expect(activityAt("/courses/c1/changelog")).toBe("other");
    expect(activityAt("/videos/v1/post")).toBe("other");
    expect(activityAt("/videos/v1/lesson")).toBe("other");
    expect(activityAt("/diagram-playground")).toBe("diagramming");
    expect(activityAt("/diagram-playground/d1")).toBe("diagramming");
    expect(activityAt("/teleprompter")).toBeNull();
    expect(activityAt("/stream-chat")).toBeNull();
    expect(activityAt("/diagram-render")).toBeNull();
  });

  it("names the Course or Video each page is about, and nothing for the rest", () => {
    const subjectAt = (path: string) => {
      const t = tab(path);
      t.interact();
      t.advance(SECOND);
      t.leave();
      const [sent] = spansToSend(t.lastFlush());
      return { courseId: sent?.courseId, videoId: sent?.videoId };
    };

    expect(subjectAt("/courses/c1")).toEqual({ courseId: "c1", videoId: null });
    expect(subjectAt("/courses/c1/planning")).toEqual({
      courseId: "c1",
      videoId: null,
    });
    expect(subjectAt("/courses/c1/sections/s1")).toEqual({
      courseId: "c1",
      videoId: null,
    });
    expect(subjectAt("/videos/v1/edit")).toEqual({
      courseId: null,
      videoId: "v1",
    });
    expect(subjectAt("/streaming/v1")).toEqual({
      courseId: null,
      videoId: "v1",
    });
    expect(subjectAt("/diagram-playground/d1")).toEqual({
      courseId: null,
      videoId: null,
    });
    expect(subjectAt("/pitches/p1")).toEqual({ courseId: null, videoId: null });
    expect(subjectAt("/")).toEqual({ courseId: null, videoId: null });
  });

  it("closes the stretch on a move to another Course or Video within the same Activity", () => {
    const t = tab("/courses/c1");
    t.interact();
    t.advance(MINUTE);
    t.go("/courses/c2/planning");
    const [first] = spansToSend(t.lastFlush());
    expect(first).toMatchObject({
      activity: "planning",
      courseId: "c1",
      startedAgoMs: MINUTE,
      endedAgoMs: 0,
    });
    t.acknowledge(t.lastFlush());
    t.advance(20 * SECOND);
    t.leave();

    const [second] = spansToSend(t.lastFlush());
    expect(second).toMatchObject({
      activity: "planning",
      courseId: "c2",
      startedAgoMs: 20 * SECOND,
    });
    expect(second?.id).not.toBe(first?.id);
  });

  it("names each span's route, and closes the stretch on a move to another page of the same Course and Activity", () => {
    const t = tab("/courses/c1");
    t.interact();
    t.advance(MINUTE);
    t.go("/courses/c1/sections/s1", "/courses/:courseId/sections/:sectionId");
    const [first] = spansToSend(t.lastFlush());
    expect(first).toMatchObject({
      activity: "planning",
      courseId: "c1",
      route: "/courses/c1",
      startedAgoMs: MINUTE,
      endedAgoMs: 0,
    });
    t.acknowledge(t.lastFlush());
    t.advance(20 * SECOND);
    t.interact();
    t.leave();

    const [second] = spansToSend(t.lastFlush());
    expect(second).toMatchObject({
      activity: "planning",
      courseId: "c1",
      route: "/courses/:courseId/sections/:sectionId",
      startedAgoMs: 20 * SECOND,
    });
    expect(second?.id).not.toBe(first?.id);
  });

  it("keeps the stretch open when only the page's ids change under the same route, Course and Activity", () => {
    const t = tab("/courses/c1/sections/s1");
    t.go("/courses/c1/sections/s1", "/courses/:courseId/sections/:sectionId");
    t.interact();
    t.advance(MINUTE);
    t.interact();
    t.go("/courses/c1/sections/s2", "/courses/:courseId/sections/:sectionId");
    t.advance(MINUTE);
    t.interact();
    t.leave();

    expect(t.sentAgo()).toEqual([
      { activity: "planning", startedAgoMs: 2 * MINUTE, endedAgoMs: 0 },
    ]);
  });

  it("sends what it holds by beacon when the page goes away", () => {
    const t = tab();
    t.interact();
    t.advance(20 * SECOND);
    t.hide();

    expect(t.lastFlush().transport).toBe("beacon");
    expect(t.sentAgo()).toEqual([
      { activity: "planning", startedAgoMs: 20 * SECOND, endedAgoMs: 0 },
    ]);
  });

  it("gives each stretch its own UUID, from the page's", () => {
    const t = tab();
    t.interact();
    t.leave();
    t.focus();
    t.interact();
    t.leave();

    const ids = t.lastFlush().spans.map((span) => span.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) {
      expect(id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      );
    }
  });
});
