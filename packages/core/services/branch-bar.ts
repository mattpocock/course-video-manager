import type { ChangeRequestState } from "./change-request-page.js";

export interface BranchBarOption {
  readonly param: string | null;
  readonly label: string;
  readonly current: boolean;
}

export interface BranchBarChangeRequest {
  readonly id: string;
  readonly title: string;
  readonly state: ChangeRequestState;
}

export interface BranchBarHead {
  readonly shortId: string;
  readonly summary: string;
}

export interface BranchBar {
  readonly courseId: string;
  readonly courseName: string;

  readonly param: string | null;
  readonly branch: string;

  readonly readOnly: boolean;
  readonly head: BranchBarHead | null;

  readonly uncommittedChanges: number | null;
  readonly uncommitted: readonly string[];
  readonly unresolvedConflicts: number | null;
  readonly canCommit: boolean;
  readonly commitsAhead: number | null;
  readonly changeRequest: BranchBarChangeRequest | null;
  readonly canRename: boolean;
  readonly options: readonly BranchBarOption[];
}

export interface VideoBranchBarOption extends BranchBarOption {
  readonly videoId: string | null;
}

export interface VideoBranchBar extends BranchBar {
  readonly options: readonly VideoBranchBarOption[];
}
