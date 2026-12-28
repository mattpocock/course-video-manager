import { describe, expect, it } from "vitest";
import { ReducerTester } from "@/test-utils/reducer-tester";
import {
  createInitialPublishPageState,
  publishPageReducer,
} from "./publish-page-reducer";

const page = () =>
  new ReducerTester(publishPageReducer, createInitialPublishPageState());

const headContext: publishPageReducer.HeadPublishContext = {
  courseId: "course-1",
  courseName: "Tiny Course",
  placeholders: "p2",
  commitId: "commit-3",
  commitName: "v1.2.3",
  commitDescription: "Section 4 refilmed",
};

describe("publishPageReducer", () => {
  it("publishing the head Commit releases it under its own name, with no Autofill, then opens the Course", () => {
    const tester = page()
      .send({ type: "include-todo-toggled", checked: false })
      .send({
        type: "publish-head-clicked",
        context: {
          courseId: "course-1",
          courseName: "Tiny Course",
          placeholders: "p2",
          commitId: "commit-3",
          commitName: "v1.2.3",
          commitDescription: "Section 4 refilmed",
        },
      });

    expect(tester.getState().publishStarted).toBe(true);
    expect(tester.getEffects()).toEqual([
      {
        type: "start-publish",
        courseId: "course-1",
        courseName: "Tiny Course",
        versionName: "v1.2.3",
        description: "Section 4 refilmed",
        includeTodoLessons: false,
        placeholders: "p2",
        commitId: "commit-3",
      },
      { type: "open-course", courseId: "course-1" },
    ]);
  });

  it("once Publish is pressed the to-do toggle is frozen and a second press starts nothing", () => {
    const tester = page()
      .send({ type: "publish-head-clicked", context: headContext })
      .resetExec()
      .send({ type: "include-todo-toggled", checked: false })
      .send({ type: "publish-head-clicked", context: headContext });

    expect(tester.getState()).toMatchObject({ includeTodoLessons: true });
    expect(tester.getEffects()).toEqual([]);
  });

  it("re-reads Publish Readiness once when this Course's Publish settles while the page is open", () => {
    const tester = page()
      .send({ type: "publish-job-observed", running: true })
      .send({ type: "publish-job-observed", running: true })
      .send({ type: "publish-job-observed", running: false })
      .send({ type: "publish-job-observed", running: false });

    expect(tester.getEffects()).toEqual([{ type: "revalidate-readiness" }]);
  });

  it("a page opened with no Publish running never re-reads on its own", () => {
    const tester = page().send({
      type: "publish-job-observed",
      running: false,
    });

    expect(tester.getEffects()).toEqual([]);
  });
});
