import { describe, expect, it } from "vitest";
import { duplicateCourseJobParams } from "./duplicate-course-job";

const base = { sourceCourseId: "c1", name: "Copy", newCourseId: "c2" };

describe("duplicateCourseJobParams", () => {
  it("names the Branch the request was on", () => {
    expect(
      duplicateCourseJobParams({ ...base, branchParam: "rework" })
    ).toEqual({ ...base, branch: "rework" });
  });

  it("names no Branch on main, so the Job picks main's head or the draft Branch", () => {
    expect(duplicateCourseJobParams({ ...base, branchParam: null })).toEqual(
      base
    );
    expect(duplicateCourseJobParams({ ...base, branchParam: "main" })).toEqual(
      base
    );
  });
});
