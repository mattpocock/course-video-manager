export interface PlanningSection {
  id: string;
  title: string;
}

export interface PlanningGoal {
  id: string;
  sectionId: string;
  title: string;
}

export interface LearningGoalDependency {
  prerequisiteId: string;
  dependentId: string;
}

export interface PlanningState {
  sections: readonly PlanningSection[];
  goals: readonly PlanningGoal[];
  dependencies: readonly LearningGoalDependency[];
}

export type PlanningSeed = PlanningState;

export type PlanningWriteRefusal =
  | { ok: false; reason: "cycle"; loop: string[] }
  | { ok: false; reason: "missing-goal"; goalId: string }
  | { ok: false; reason: "missing-section"; sectionId: string };

export type PlanningWriteResult = { ok: true } | PlanningWriteRefusal;
