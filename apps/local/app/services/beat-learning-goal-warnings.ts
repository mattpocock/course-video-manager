/**
 * Beat <-> Learning Goal dependency warnings, the predicates `cvm section
 * lint` reports.
 *
 * Every Beat is expected to serve at least one Learning Goal of its Section
 * (see GLOSSARY.md's Beat / Learning Goal entries) — but ONLY once the Section
 * has any Learning Goals at all. A Section with none yet (or a standalone /
 * pitch-bound Video with no Section) is exempt: there is nothing to serve, so
 * neither warning fires. Pure and derived, never stored. Beats are deprecated
 * (#2891), so the app no longer shows these: only `section lint` reads them.
 */

import type { BeatKind } from "@/features/beats/beat-kinds";

export type LearningGoalWarningKind = "noBeats";
export type LearningGoalWarning = { kind: LearningGoalWarningKind };

export type BeatWarningKind = "noLearningGoal";
export type BeatWarning = { kind: BeatWarningKind };

/** Whether a Section has any (non-archived) Learning Goals to serve. */
export const sectionHasLearningGoals = (
  learningGoals: readonly { id: string }[]
): boolean => learningGoals.length > 0;

/**
 * A Learning Goal warns when the Section has Learning Goals (checked by the
 * caller — see {@link sectionHasLearningGoals}) and no Beat anywhere in the
 * Section lists it among the Learning Goals it serves.
 */
export const computeLearningGoalWarnings = (input: {
  learningGoalId: string;
  /** Every Beat in the Learning Goal's Section, across all its Lessons/Videos. */
  beats: readonly { learningGoalIds: readonly string[] }[];
}): LearningGoalWarning[] => {
  const isServed = input.beats.some((beat) =>
    beat.learningGoalIds.includes(input.learningGoalId)
  );
  return isServed ? [] : [{ kind: "noBeats" }];
};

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
