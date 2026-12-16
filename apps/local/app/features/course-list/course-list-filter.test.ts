import { describe, expect, it } from "vitest";
import { courseListFilterOf, courseListHref } from "./course-list-filter";

const at = (href: string) => new URL(href, "http://localhost").searchParams;

describe("the Courses list filter", () => {
  it("shows active Courses by default", () => {
    expect(courseListFilterOf(at("/"))).toBe("active");
  });

  it("shows archived Courses when its link asks", () => {
    expect(courseListFilterOf(at(courseListHref("archived")))).toBe("archived");
  });

  it("falls back to active Courses for an unknown value", () => {
    expect(courseListFilterOf(at("/?show=nonsense"))).toBe("active");
  });

  it("lives on the home page", () => {
    expect(courseListHref("active")).toBe("/");
    expect(new URL(courseListHref("archived"), "http://x").pathname).toBe("/");
  });
});
