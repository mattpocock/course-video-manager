import { describe, expect, it } from "vitest";
import { ReducerTester } from "@/test-utils/reducer-tester";
import {
  createInitialGlobalSearchState,
  globalSearchReducer,
} from "./global-search-reducer";
import { globalSearchRows } from "./global-search-selectors";

type Hit = globalSearchReducer.Hit;

const video: Hit = {
  kind: "video",
  id: "v1",
  format: "landscape",
  title: "Effect in anger",
  field: "title",
  snippet: "Effect in anger",
};
const short: Hit = {
  kind: "video",
  id: "v-short",
  format: "short",
  title: "effect-short.mp4",
  field: "title",
  snippet: "effect-short.mp4",
};
const lesson: Hit = {
  kind: "lesson",
  id: "l1",
  courseId: "c1",
  sectionId: "s1",
  path: "Effect basics",
  field: "title",
  snippet: "Effect basics",
};
const course: Hit = {
  kind: "course",
  id: "c1",
  courseId: "c1",
  name: "Effect Course",
  field: "name",
  snippet: "Effect Course",
};

const tester = () =>
  new ReducerTester(globalSearchReducer, createInitialGlobalSearchState());

describe("globalSearchReducer", () => {
  it("the shortcut opens it empty, and the same key closes it", () => {
    const t = tester()
      .send({ type: "shortcut-pressed", repeat: false })
      .send({ type: "query-typed", query: "eff" });
    expect(t.getState()).toMatchObject({ open: true, query: "eff" });

    t.send({ type: "shortcut-pressed", repeat: false });
    expect(t.getState().open).toBe(false);

    // Opened again, from the sidebar this time: a fresh, empty box.
    t.send({ type: "search-button-clicked" });
    expect(t.getState()).toMatchObject({
      open: true,
      query: "",
      status: "idle",
      hits: [],
    });
  });

  it("holding the shortcut down toggles it once, not on every auto-repeat", () => {
    const t = tester()
      .send({ type: "shortcut-pressed", repeat: false })
      .send({ type: "shortcut-pressed", repeat: true })
      .send({ type: "shortcut-pressed", repeat: true });
    expect(t.getState().open).toBe(true);

    t.send({ type: "shortcut-pressed", repeat: false }).send({
      type: "shortcut-pressed",
      repeat: true,
    });
    expect(t.getState().open).toBe(false);
  });

  it("fast typing replaces the pending search, and a late result for the old query is ignored", () => {
    const t = tester();

    // Each keystroke declares a new search; the real `exec.replace` cancels
    // the one before it (its timer and request).
    t.send({ type: "shortcut-pressed", repeat: false })
      .send({ type: "query-typed", query: "ef" })
      .send({ type: "query-typed", query: "effect" });

    expect(t.getEffects()).toEqual([
      { type: "search", query: "ef" },
      { type: "search", query: "effect" },
    ]);
    expect(t.getState().status).toBe("searching");

    t.send({ type: "results-arrived", query: "ef", hits: [video] });
    expect(t.getState()).toMatchObject({ status: "searching", hits: [] });

    t.send({ type: "results-arrived", query: "effect", hits: [course] });
    expect(t.getState()).toMatchObject({ status: "done", hits: [course] });
  });

  it("arrows and Enter open the picked result through its deep link", () => {
    const t = tester()
      .send({ type: "shortcut-pressed", repeat: false })
      .send({ type: "query-typed", query: "effect" })
      .send({
        type: "results-arrived",
        query: "effect",
        hits: [course, lesson, short, video],
      });

    // Grouped by kind: Videos, Shorts, Courses, Sections, Lessons.
    expect(globalSearchRows(t.getState()).map((r) => r.hit.id)).toEqual([
      "v1",
      "v-short",
      "c1",
      "l1",
    ]);

    t.resetExec()
      .send({ type: "arrow-pressed", direction: "down" })
      .send({ type: "result-picked", index: t.getState().highlighted });
    expect(t.getEffects()).toEqual([
      { type: "navigate", path: "/videos/v-short/edit" },
    ]);
    expect(t.getState().open).toBe(false);

    // A Lesson opens its Section page at the Lesson; a Video its editor.
    const reopen = () =>
      t
        .resetExec()
        .send({ type: "shortcut-pressed", repeat: false })
        .send({ type: "query-typed", query: "effect" })
        .send({
          type: "results-arrived",
          query: "effect",
          hits: [course, lesson, short, video],
        })
        .resetExec();

    reopen().send({ type: "result-picked", index: 3 });
    expect(t.getEffects()).toEqual([
      { type: "navigate", path: "/courses/c1/sections/s1#l1" },
    ]);

    reopen().send({ type: "result-picked", index: 0 });
    expect(t.getEffects()).toEqual([
      { type: "navigate", path: "/videos/v1/edit" },
    ]);
  });
});
