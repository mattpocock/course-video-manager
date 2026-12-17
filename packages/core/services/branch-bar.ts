export interface BranchBarOption {
  readonly param: string | null;
  readonly label: string;
  readonly current: boolean;
}

export interface BranchBar {
  readonly courseId: string;
  readonly courseName: string;

  readonly param: string | null;
  readonly branch: string;

  readonly readOnly: boolean;

  readonly uncommittedChanges: number | null;
  readonly options: readonly BranchBarOption[];
}

export interface VideoBranchBarOption extends BranchBarOption {
  readonly videoId: string | null;
}

export interface VideoBranchBar extends BranchBar {
  readonly options: readonly VideoBranchBarOption[];
}

export const MAIN_DRAFT_LABEL = "main · Draft";
