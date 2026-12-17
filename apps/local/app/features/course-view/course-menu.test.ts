import { describe, expect, it, vi } from "vitest";
import { courseMenuGroups, type CourseMenuAction } from "./course-menu";

const labelsOf = (items: readonly unknown[] = []) =>
  items.flatMap((item) =>
    item && typeof item === "object" && "label" in item ? [item.label] : []
  );

describe("the Course menu", () => {
  it("opens the course's Planning Diagram", () => {
    const run = vi.fn<(action: CourseMenuAction) => void>();
    const groups = courseMenuGroups(
      { id: "course-1", archived: false, isDraft: true },
      run
    );

    expect(labelsOf(groups.open)).toContain("Open Planning Diagram");
    const item = groups.open?.find(
      (i) => i && "label" in i && i.label === "Open Planning Diagram"
    );
    if (item && "onSelect" in item) item.onSelect();
    expect(run).toHaveBeenCalledWith("open-planning-diagram");
  });

  it("opens the Course's Members page", () => {
    const run = vi.fn<(action: CourseMenuAction) => void>();
    const groups = courseMenuGroups(
      { id: "course-1", archived: false, isDraft: false },
      run
    );

    const item = groups.open?.find(
      (i) => i && "label" in i && i.label === "Members"
    );
    if (item && "onSelect" in item) item.onSelect();
    expect(run).toHaveBeenCalledWith("view-members");
  });

  it("opens the Course's Branches page", () => {
    const run = vi.fn<(action: CourseMenuAction) => void>();
    const groups = courseMenuGroups(
      { id: "course-1", archived: false, isDraft: false },
      run
    );

    const item = groups.open?.find(
      (i) => i && "label" in i && i.label === "Branches"
    );
    if (item && "onSelect" in item) item.onSelect();
    expect(run).toHaveBeenCalledWith("view-branches");
  });
});
