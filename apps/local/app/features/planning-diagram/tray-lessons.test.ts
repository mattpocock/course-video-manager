import { describe, expect, it } from "vitest";
import type {
  PlanningGoal,
  PlanningLesson,
} from "@/packages/planning-diagram/store";
import { trayLessons } from "./tray-lessons";

const lesson = (id: string, sectionId: string): PlanningLesson => ({
  id,
  sectionId,
  title: id,
});
const goal = (id: string, lessonId: string): PlanningGoal => ({
  id,
  lessonId,
  sectionId: "s1",
  title: id,
  priority: 2,
});

const lessons = [lesson("l1", "s1"), lesson("other", "s2"), lesson("l2", "s1")];

describe("trayLessons", () => {
  it("lists a Section's Lessons in order, each with its goals that have no box", () => {
    const rows = trayLessons("s1", lessons, {
      unplacedLessons: lessons,
      unplacedGoals: [goal("a", "l1"), goal("b", "l2"), goal("c", "l1")],
    });

    expect(
      rows.map((r) => [r.lesson.id, r.placed, r.goals.map((g) => g.id)])
    ).toEqual([
      ["l1", false, ["a", "c"]],
      ["l2", false, ["b"]],
    ]);
  });

  it("lists every Lesson of the Section, placed ones marked as placed", () => {
    const rows = trayLessons("s1", lessons, {
      unplacedLessons: lessons.filter((l) => l.id === "l2"),
      unplacedGoals: [],
    });

    expect(rows.map((r) => [r.lesson.id, r.placed])).toEqual([
      ["l1", true],
      ["l2", false],
    ]);
  });
});
