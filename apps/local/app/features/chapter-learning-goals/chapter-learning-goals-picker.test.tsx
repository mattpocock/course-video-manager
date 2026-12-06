import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ChapterLearningGoalOptions,
  ChapterLearningGoalPills,
} from "./chapter-learning-goals-picker";

const goals = [
  { id: "g1", title: "Explain fractional indexing", lessonId: "l1" },
  { id: "g2", title: "Detect a cycle", lessonId: "l1" },
];

describe("ChapterLearningGoalOptions", () => {
  it("checks the Learning Goals the Chapter already serves", () => {
    const html = renderToStaticMarkup(
      <ChapterLearningGoalOptions
        options={goals}
        selectedIds={["g2"]}
        onToggle={() => {}}
      />
    );
    expect([...html.matchAll(/aria-checked="true"/g)]).toHaveLength(1);
    expect([...html.matchAll(/aria-checked="false"/g)]).toHaveLength(1);
  });

  it("names an untitled Learning Goal rather than rendering an empty row", () => {
    expect(
      renderToStaticMarkup(
        <ChapterLearningGoalOptions
          options={[{ id: "g1", title: "", lessonId: null }]}
          selectedIds={[]}
          onToggle={() => {}}
        />
      )
    ).toContain("(untitled)");
  });
});

describe("ChapterLearningGoalPills", () => {
  it("shows each served goal's full title, in the Section's order", () => {
    const html = renderToStaticMarkup(
      <ChapterLearningGoalPills
        options={goals}
        selectedIds={["g2", "g1"]}
        videoLessonId="l1"
      />
    );
    expect(html.indexOf("Explain fractional indexing")).toBeLessThan(
      html.indexOf("Detect a cycle")
    );
    expect(html).not.toContain("amber");
  });

  it("flags in amber a served goal in no Lesson, or in another Lesson", () => {
    const html = renderToStaticMarkup(
      <ChapterLearningGoalPills
        options={[
          { id: "here", title: "Here", lessonId: "l1" },
          { id: "loose", title: "Loose", lessonId: null },
          { id: "elsewhere", title: "Elsewhere", lessonId: "l2" },
        ]}
        selectedIds={["here", "loose", "elsewhere"]}
        videoLessonId="l1"
      />
    );
    expect([...html.matchAll(/bg-amber/g)]).toHaveLength(2);
    expect(html).toContain('title="In no Lesson"');
    expect(html).toContain('title="In another Lesson"');
  });
});
