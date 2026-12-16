export interface PlanningSection {
  id: string;
  title: string;
  lineageId?: string;
}

export interface PlanningLesson {
  id: string;
  sectionId: string;
  title: string;
  dependencies?: readonly string[];
  priority?: number;
  lineageId?: string;
}

export interface PlanningGoal {
  id: string;
  lessonId: string | null;
  sectionId: string | null;
  title: string;
  description?: string;
  priority: number;
  lineageId?: string;
}

export interface LearningGoalDependency {
  prerequisiteId: string;
  dependentId: string;
}

export interface PlanningState {
  sections: readonly PlanningSection[];
  lessons: readonly PlanningLesson[];
  goals: readonly PlanningGoal[];
  dependencies: readonly LearningGoalDependency[];
}

export type PlanningSeed = PlanningState;

export interface DeletedGoalRecord {
  goal: PlanningGoal;
  dependencies: readonly LearningGoalDependency[];
}

export interface PlanningSnapshot {
  state: PlanningState;
  deleted: readonly DeletedGoalRecord[];
}

export type PlanningWriteRefusal =
  | { ok: false; reason: "cycle"; loop: string[] }
  | { ok: false; reason: "missing-goal"; goalId: string }
  | { ok: false; reason: "missing-section"; sectionId: string }
  | { ok: false; reason: "missing-lesson"; lessonId: string };

export type PlanningWriteResult = { ok: true } | PlanningWriteRefusal;

export type PlanningRestoreResult =
  | { ok: true; refusedLoops: readonly (readonly string[])[] }
  | Exclude<PlanningWriteRefusal, { reason: "cycle" }>;
