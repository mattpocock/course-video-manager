import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ChapterLearningGoalOptions,
  ChapterLearningGoalPills,
  toggleLearningGoal,
} from "./chapter-learning-goals-picker";

const goals = [
  { id: "g1", title: "Explain fractional indexing" },
  { id: "g2", title: "Detect a cycle" },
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
          options={[{ id: "g1", title: "" }]}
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
      <ChapterLearningGoalPills options={goals} selectedIds={["g2", "g1"]} />
    );
    expect(html.indexOf("Explain fractional indexing")).toBeLessThan(
      html.indexOf("Detect a cycle")
    );
    expect(html).not.toContain("truncate");
  });
});

describe("toggleLearningGoal", () => {
  it("adds a goal not yet served, and removes one already served", () => {
    expect(toggleLearningGoal(["g1"], "g2")).toEqual(["g1", "g2"]);
    expect(toggleLearningGoal(["g1", "g2"], "g1")).toEqual(["g2"]);
  });
});
