import { describe, it, expect } from "vitest";
import {
  onCourseEditorRefusal,
  readCourseEditorRefusal,
  reportCourseEditorResult,
} from "./course-editor-failure";
import { VERSION_NOT_DRAFT_MESSAGE } from "@/services/version-not-draft-message";

describe("readCourseEditorRefusal", () => {
  it("a Stale Write is told apart, carrying its message for the toast", () => {
    expect(
      readCourseEditorRefusal({
        refused: "This Lesson changed elsewhere. Reload to see the latest.",
      })
    ).toEqual({
      kind: "stale-write",
      message: "This Lesson changed elsewhere. Reload to see the latest.",
      event: null,
    });
  });

  it("Version-not-Draft still reloads into the new Draft", () => {
    expect(
      readCourseEditorRefusal({ refused: VERSION_NOT_DRAFT_MESSAGE })
    ).toEqual({
      kind: "version-not-draft",
      message: VERSION_NOT_DRAFT_MESSAGE,
      event: null,
    });
  });

  it("any other refusal is a divergence report", () => {
    expect(
      readCourseEditorRefusal({ refused: "Section path 01-intro is taken" })
    ).toEqual({
      kind: "divergence",
      message: "Section path 01-intro is taken",
      event: null,
    });
  });

  it("a save that landed is no refusal", () => {
    expect(readCourseEditorRefusal(null)).toBeNull();
    expect(readCourseEditorRefusal({ id: "lesson-1" })).toBeNull();
    expect(readCourseEditorRefusal(undefined)).toBeNull();
  });
});

describe("course editor refusals reach the page", () => {
  it("a refused save is told to every listener, and a landed one to none", () => {
    const heard: string[] = [];
    const stop = onCourseEditorRefusal((conflict) => heard.push(conflict.kind));

    reportCourseEditorResult({
      refused: "This Section changed elsewhere. Reload to see the latest.",
    });
    reportCourseEditorResult({ id: "lesson-1" });
    stop();
    reportCourseEditorResult({ refused: "Section path 01-intro is taken" });

    expect(heard).toEqual(["stale-write"]);
  });
});

describe("a refusal carries the event it refused", () => {
  it("so an editor can open again holding the unsaved text", () => {
    const refused: unknown[] = [];
    const stop = onCourseEditorRefusal((conflict) =>
      refused.push(conflict.event)
    );
    const event = {
      type: "update-section-description" as const,
      sectionId: "s1",
      description: "Mine",
      expectedRev: 2,
    };

    reportCourseEditorResult(
      { refused: "This Section changed elsewhere. Reload to see the latest." },
      event
    );
    stop();

    expect(refused).toEqual([event]);
  });
});
