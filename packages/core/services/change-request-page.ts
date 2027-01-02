import type { ChangeRequestConflict } from "./change-request-errors.js";
import type { PreviewNode } from "./change-request-preview.js";
import type { TreeSnapshot } from "./tree-diff.js";

export type ChangeRequestState = "open" | "merged" | "closed";

export interface ChangeRequestView {
  readonly id: string;
  readonly courseId: string;
  readonly branchId: string;
  readonly branch: string;
  readonly title: string;
  readonly description: string;
  readonly author: string;
  readonly state: ChangeRequestState;
  readonly mergeCommit: string | null;
  readonly mergedBy: string | null;
  readonly createdAt: Date;
  readonly closedAt: Date | null;
}

export interface ChangeRequestPage {
  readonly course: { readonly id: string; readonly name: string };
  readonly changeRequest: ChangeRequestView;
  readonly changes: readonly string[];
  readonly preview: readonly PreviewNode[];
  readonly conflicts: readonly ChangeRequestConflict[];
  readonly canMerge: boolean;
  readonly canClose: boolean;
}

export interface BranchChangeRequest {
  readonly id: string;
  readonly title: string;
  readonly state: ChangeRequestState;
  readonly mergeCommit: string | null;
  readonly mergedBy: string | null;
}

export type ChangeRequestIntent = "merge" | "close";

export type ChangeRequestActionResult = { readonly error: string | null };

export interface ChangeRequestPrototypePage {
  readonly course: { readonly id: string; readonly name: string };
  readonly changeRequest: ChangeRequestView;
  readonly conflicts: readonly ChangeRequestConflict[];
  readonly main: TreeSnapshot;
  readonly merged: TreeSnapshot;
}
