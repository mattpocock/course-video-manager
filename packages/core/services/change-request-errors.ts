import { Data } from "effect";

export type ChangeRequestRefusedReason =
  | "main"
  | "title"
  | "already-open"
  | "not-open"
  | "uncommitted-changes"
  | "unresolved-conflicts"
  | "pending-merge"
  | "nothing-to-merge"
  | "conflicts-with-main"
  | "main-draft-conflicts"
  | "approval-note-required";

export interface ChangeRequestConflict {
  readonly id: string | null;
  readonly rule: string;
  readonly kind: string;
  readonly lineageId: string;
  readonly label: string;
  readonly field: string;
  readonly base: string | null;
  readonly ours: string | null;
  readonly theirs: string | null;
}

export class ChangeRequestRefusedError extends Data.TaggedError(
  "ChangeRequestRefusedError"
)<{
  courseId: string;
  changeRequestId: string | null;
  branch: string;
  reason: ChangeRequestRefusedReason;
  state: string | null;
  uncommittedChanges: number;
  conflicts: readonly ChangeRequestConflict[];
}> {
  override get message() {
    const update = `Run Update from main on the Branch ('cvm branch update --course ${this.courseId} --branch ${this.branch}'), resolve its Conflicts there, Commit, then merge again.`;
    switch (this.reason) {
      case "main":
        return `A Change Request is opened for a Branch, never for main: name one with --branch.`;
      case "title":
        return `A Change Request needs a title.`;
      case "already-open":
        return `Branch "${this.branch}" already has an open Change Request (${this.changeRequestId}).`;
      case "not-open":
        return `Change Request ${this.changeRequestId} is ${this.state}, not open, so nothing was changed.`;
      case "uncommitted-changes":
        return `Branch "${this.branch}" has ${this.uncommittedChanges} uncommitted change(s), so its Change Request is not merged. Commit them first ('cvm course commit --branch ${this.branch}'), then merge again; if main has moved, run Update from main on the Branch before merging.`;
      case "unresolved-conflicts":
        return `Branch "${this.branch}" has ${this.conflicts.length} unresolved Conflict(s) from Update from main (listed in conflicts), so its Change Request is not merged. Resolve them ('cvm conflict resolve --branch ${this.branch}'), Commit, then merge again.`;
      case "pending-merge":
        return `Branch "${this.branch}" has resolved every Conflict of its Update from main but not Committed it, so its Change Request is not merged. Commit it ('cvm course commit --branch ${this.branch}'), then merge again.`;
      case "nothing-to-merge":
        return `Branch "${this.branch}" has no Commit that main lacks, so there is nothing to merge. Commit on the Branch first.`;
      case "conflicts-with-main":
        return `main has moved since Branch "${this.branch}" last merged it, and the two conflict (${this.conflicts.length} Conflict(s), listed in conflicts), so its Change Request is not merged. ${update}`;
      case "approval-note-required":
        return `An Agent merges Change Request ${this.changeRequestId} only with --approval-note <text> saying where a Person with Can Merge approved it (a board message, say), so it was not merged. Ask for the approval, then merge again with the note.`;
      case "main-draft-conflicts":
        return `main's Draft has uncommitted changes that conflict with Branch "${this.branch}" (${this.conflicts.length} Conflict(s), listed in conflicts), so its Change Request is not merged. Commit or undo those changes on main's Draft, then merge again.`;
    }
  }
}
