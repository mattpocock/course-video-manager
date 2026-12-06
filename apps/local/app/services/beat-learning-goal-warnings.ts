/**
 * The Beat Warning, a predicate `cvm section lint` reports.
 *
 * Every Beat is expected to serve at least one Learning Goal of its Section
 * (see GLOSSARY.md's Beat / Learning Goal entries) — but ONLY once the Section
 * has any Learning Goals at all. A Section with none yet (or a standalone /
 * pitch-bound Video with no Section) is exempt: there is nothing to serve, so
 * the warning doesn't fire. Pure and derived, never stored. Beats are
 * deprecated (#2891), so the app no longer shows it: only `section lint` reads
 * it. The Learning Goal Warning now lives in chapter-learning-goal-warnings.ts,
 * counting Chapters (and, until the Beat ticket, Beats).
 */

import type { BeatKind } from "@/features/beats/beat-kinds";

export type BeatWarningKind = "noLearningGoal";
export type BeatWarning = { kind: BeatWarningKind };

/** Whether a Section has any (non-archived) Learning Goals to serve. */
export const sectionHasLearningGoals = (
  learningGoals: readonly { id: string }[]
): boolean => learningGoals.length > 0;

/**
 * A Beat warns when its Section has Learning Goals but the Beat serves none
 * of them. A Beat whose Video has no Section (standalone / pitch-bound) is
 * never passed `sectionHasLearningGoals: true`, so it never warns. A `setup`
 * Beat never warns either — it records a playground/repo requirement, not
 * something the viewer is taught, so it's exempt from the Learning Goal
 * expectation regardless of `sectionHasLearningGoals`/`learningGoalIds`.
 */
export const computeBeatWarnings = (input: {
  kind: BeatKind;
  sectionHasLearningGoals: boolean;
  learningGoalIds: readonly string[];
}): BeatWarning[] => {
  if (input.kind === "setup") return [];
  if (!input.sectionHasLearningGoals) return [];
  return input.learningGoalIds.length === 0 ? [{ kind: "noLearningGoal" }] : [];
};
