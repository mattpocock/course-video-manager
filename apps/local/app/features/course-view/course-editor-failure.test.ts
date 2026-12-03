import { describe, it, expect } from "vitest";
import { classifyCourseEditorConflict } from "./course-editor-failure";
import { VERSION_NOT_DRAFT_MESSAGE } from "@/services/version-not-draft-message";

const body = (message: string) => JSON.stringify(message);

describe("classifyCourseEditorConflict", () => {
  it("a Stale Write is told apart, carrying its message for the toast", () => {
    expect(
      classifyCourseEditorConflict(
        body("This Lesson changed elsewhere. Reload to see the latest.")
      )
    ).toEqual({
      kind: "stale-write",
      message: "This Lesson changed elsewhere. Reload to see the latest.",
    });
  });

  it("Version-not-Draft still reloads into the new Draft", () => {
    expect(
      classifyCourseEditorConflict(body(VERSION_NOT_DRAFT_MESSAGE))
    ).toEqual({
      kind: "version-not-draft",
      message: VERSION_NOT_DRAFT_MESSAGE,
    });
  });

  it("any other 409 is a divergence report", () => {
    expect(
      classifyCourseEditorConflict(body("Section path 01-intro is taken"))
    ).toEqual({
      kind: "divergence",
      message: "Section path 01-intro is taken",
    });
  });
});
