import type { BranchChangeRequest } from "./change-request-page.js";
import type {
  TreeChange,
  TreeEntityKind,
  TreeRelationKind,
} from "./tree-diff.js";

export interface OpenBranchRow {
  readonly name: string;
  readonly owner: string | null;
  readonly editors: readonly string[];
  readonly createdAt: Date;
  readonly uncommittedChanges: number;
  readonly uncommitted: readonly string[];
  readonly commitsAhead: number;
  readonly mainMoved: boolean;
  readonly changeRequest: BranchChangeRequest | null;
  readonly canEdit: boolean;
  readonly canDelete: boolean;
  readonly canManageEditors: boolean;
}

export interface ClosedBranchRow {
  readonly name: string;
  readonly owner: string | null;
  readonly state: "merged" | "deleted";
  readonly closedBy: string | null;
  readonly closedAt: Date;
  readonly changeRequest: BranchChangeRequest | null;
}

export interface BranchesPage {
  readonly course: { readonly id: string; readonly name: string };
  readonly canCreate: boolean;
  readonly open: readonly OpenBranchRow[];
  readonly closed: readonly ClosedBranchRow[];
}

const ENTITY: Record<TreeEntityKind, string> = {
  section: "Section",
  lesson: "Lesson",
  video: "Video",
  learningGoal: "Learning Goal",
  clip: "Clip",
  chapter: "Chapter",
  clipMockup: "Clip Mockup",
  thumbnail: "Thumbnail",
};

const RELATION: Record<TreeRelationKind, string> = {
  learningGoalDependency: "Learning Goal Dependency",
  lessonDependency: "Lesson Dependency",
  chapterLearningGoal: "Chapter–goal link",
};

export const describeChange = (change: TreeChange): string => {
  if ("relation" in change) {
    return `${RELATION[change.relation]} ${change.change}`;
  }
  const what =
    change.label === ""
      ? ENTITY[change.entity]
      : `${ENTITY[change.entity]} "${change.label}"`;
  switch (change.change) {
    case "added":
    case "archived":
      return `${what}: ${change.change}`;
    case "moved":
      return `${what}: moved`;
    case "changed":
      return `${what}: changed ${change.fields.join(", ")}`;
  }
};
