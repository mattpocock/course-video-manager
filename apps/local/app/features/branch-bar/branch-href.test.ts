import { describe, expect, it } from "vitest";
import type { BranchBar, VideoBranchBar } from "@cvm/core/services/branch-bar";
import { branchBarUrl, coursePageHref, switchHref } from "./branch-href";
import { branchParamOf, withBranch } from "./branch-param";

const bar: BranchBar = {
  courseId: "c1",
  courseName: "Tiny Course",
  param: "rework",
  branch: "rework",
  readOnly: false,
  head: null,
  uncommittedChanges: 2,
  commitsAhead: 0,
  changeRequest: null,
  canRename: true,
  uncommitted: [],
  unresolvedConflicts: 0,
  canCommit: true,
  options: [
    { param: null, label: "main · Draft", current: false },
    { param: "main", label: "main", current: false },
    { param: "rework", label: "rework", current: true },
  ],
};

const option = <T>(options: readonly T[], i: number): T => {
  const found = options[i];
  if (found === undefined) throw new Error(`no option ${i}`);
  return found;
};

describe("the branch parameter", () => {
  it("reads it, treating an empty one as none", () => {
    expect(branchParamOf("/courses/c1?branch=rework")).toBe("rework");
    expect(branchParamOf("http://x/courses/c1?branch=")).toBeNull();
    expect(branchParamOf("/courses/c1")).toBeNull();
  });

  it("sets and takes it off, keeping the path's other parameters and hash", () => {
    expect(withBranch("/courses/c1?view=x#l1", "rework")).toBe(
      "/courses/c1?view=x&branch=rework#l1"
    );
    expect(withBranch("/courses/c1?branch=rework", null)).toBe("/courses/c1");
    expect(withBranch("/api/course-editor", "a/b")).toBe(
      "/api/course-editor?branch=a%2Fb"
    );
  });
});

describe("the Branch Bar's links", () => {
  it("reads a Course page's bar on its Branch, and a Video page's by the Video", () => {
    expect(
      branchBarUrl({ kind: "course", courseId: "c1", param: "rework" })
    ).toBe("/api/courses/c1/branch-bar?branch=rework");
    expect(branchBarUrl({ kind: "video", videoId: "v1" })).toBe(
      "/api/videos/v1/branch-bar"
    );
  });

  it("names the course page on the bar's Branch", () => {
    expect(coursePageHref(bar)).toBe("/courses/c1?branch=rework");
    expect(coursePageHref({ ...bar, param: null })).toBe("/courses/c1");
  });

  it("switches a Course page to the same page on the other Branch", () => {
    expect(
      switchHref(bar, option(bar.options, 1), "/courses/c1/planning")
    ).toBe("/courses/c1/planning?branch=main");
    expect(
      switchHref(bar, option(bar.options, 0), "/courses/c1/planning")
    ).toBe("/courses/c1/planning");
  });

  it("switches a Video page to the same Video by Lineage, or else the course page", () => {
    const videoBar: VideoBranchBar = {
      ...bar,
      options: [
        { ...option(bar.options, 0), videoId: "v-main-draft" },
        { ...option(bar.options, 1), videoId: null },
        { ...option(bar.options, 2), videoId: "v-rework" },
      ],
    };
    expect(
      switchHref(videoBar, option(videoBar.options, 0), "/videos/v-rework/edit")
    ).toBe("/videos/v-main-draft/edit");
    expect(
      switchHref(videoBar, option(videoBar.options, 1), "/videos/v-rework/edit")
    ).toBe("/courses/c1?branch=main");
  });
});
