import { Data } from "effect";
import { VERSION_NOT_DRAFT_MESSAGE } from "./version-not-draft-message.js";
import type { PublishStatus } from "./commit.js";
import { lessonHasVideosMessage } from "./lesson-has-videos-message.js";

export class NotFoundError extends Data.TaggedError("NotFoundError")<{
  type: string;
  params: object;
  message?: string;
}> {}

export class UnknownDBServiceError extends Data.TaggedError(
  "UnknownDBServiceError"
)<{
  cause: unknown;
}> {}

export class StaleWriteError extends Data.TaggedError("StaleWriteError")<{
  noun: string;
  id: string;
  expectedRev: number;
  currentRev: number;
  message: string;
}> {}

/**
 * A head write that named the head it expected to replace found a different
 * one stored: the Diagram changed somewhere the writer hasn't seen.
 */
export class DiagramHeadMovedError extends Data.TaggedError(
  "DiagramHeadMovedError"
)<{
  diagramId: string;
  expectedHash: string | null;
  storedHash: string | null;
}> {
  override get message() {
    return "This diagram changed elsewhere since it was loaded";
  }
}

/**
 * Write-closure: only the Draft accepts section/lesson/video/clip
 * writes. A Commit is immutable, and every DB-mutation
 * entry point rejects writes into one with this error (see issue #1348).
 */
interface NotDraftFields {
  versionId: string;
  commitState: string;
}

export class NotDraftError extends Data.TaggedError(
  "NotDraftError"
)<NotDraftFields> {
  // Serialized as the 409 body; browsers match on it to treat the failure as
  // terminal (surface + force reload into the new Draft — issue #1403).
  override get message() {
    return VERSION_NOT_DRAFT_MESSAGE;
  }
}

/**
 * Landing or failing a Publish acts only on a Commit whose Publish is in
 * progress: a compare-and-set, so a stale banner or a double-click cannot move
 * a Commit that already landed or failed, or the Draft. `publishStatus` is
 * null when the id is not a Commit.
 */
export class PublishNotInProgressError extends Data.TaggedError(
  "PublishNotInProgressError"
)<{
  commitId: string;
  publishStatus: PublishStatus | null;
}> {
  override get message() {
    return this.publishStatus === null
      ? `${this.commitId} is not a Commit, so it has no Publish in progress`
      : `${this.commitId} has no Publish in progress (its Publish Status is ${this.publishStatus})`;
  }
}

interface PublishInProgressFields {
  courseId: string;
  commitId: string;
}

const publishInProgressMessage = (e: PublishInProgressFields) =>
  `Publish refused: the Course already has a Publish in progress, of Commit ${e.commitId}. Wait for it to finish, or reconcile a cut-off one with 'cvm course publish reconcile ${e.courseId}' or on the publish page.`;

export class PublishInProgressError extends Data.TaggedError(
  "PublishInProgressError"
)<PublishInProgressFields> {
  override get message() {
    return publishInProgressMessage(this);
  }
}

export type NotHeadCommitReason = "older-commit" | "draft" | "other-course";

const notHeadCommitMessage = (e: {
  commitId: string;
  headCommitId: string | null;
  reason: NotHeadCommitReason;
}) => {
  const head =
    e.headCommitId === null
      ? "The Course has no Commit yet"
      : `The head Commit is ${e.headCommitId}`;
  switch (e.reason) {
    case "older-commit":
      return `Publish refused: ${e.commitId} is not the Main Branch's head Commit, and Publish only moves forward. ${head}. To release changes, make them in the Draft, then Commit and Publish.`;
    case "draft":
      return `Publish refused: ${e.commitId} is the Draft, not a Commit. Commit it first, or Publish without a Commit id to Commit and Publish in one step. ${head}.`;
    case "other-course":
      return `Publish refused: ${e.commitId} is a Commit of another Course. ${head}.`;
  }
};

export class NotHeadCommitError extends Data.TaggedError("NotHeadCommitError")<{
  courseId: string;
  commitId: string;
  headCommitId: string | null;
  reason: NotHeadCommitReason;
}> {
  override get message() {
    return notHeadCommitMessage(this);
  }
}

export type RevertRefusedReason =
  "not-on-main" | "first-commit" | "already-reverting" | "nothing-to-revert";

interface RevertRefusedFields {
  courseId: string;
  commitId: string;
  headCommitId: string | null;
  branch: string;
  reason: RevertRefusedReason;
}

const revertRefusedMessage = (e: RevertRefusedFields) => {
  switch (e.reason) {
    case "not-on-main":
      return `Revert refused: Commit ${e.commitId} is not in the Main Branch's history (its head is ${e.headCommitId ?? "none"}). Only a Commit that reached main, or one inside a merged Change Request, can be reverted.`;
    case "first-commit":
      return `Revert refused: ${e.commitId} is the Course's first Commit, so it has no parent to go back to.`;
    case "already-reverting":
      return `Revert refused: Branch "${e.branch}" is already open for this Commit's Revert. Merge or delete it first ('cvm branch delete --course ${e.courseId} ${e.branch}').`;
    case "nothing-to-revert":
      return `Revert refused: main's head already holds none of Commit ${e.commitId}'s changes, so its Revert would change nothing.`;
  }
};

export class RevertRefusedError extends Data.TaggedError(
  "RevertRefusedError"
)<RevertRefusedFields> {
  override get message() {
    return revertRefusedMessage(this);
  }
}

/**
 * The Commit's copy left a table short: the Commit has fewer (or more) live
 * rows of `table` than the Draft it was copied from. Raised inside the Commit
 * transaction, so nothing is written — the Draft is untouched and no Commit
 * exists. A copy-path bug, never a user error.
 */
interface CopyIncompleteFields {
  table: string;
  sourceCount: number;
  copyCount: number;
  sourceVersionId: string;
}

const copyIncompleteMessage = (e: CopyIncompleteFields) =>
  `Commit refused: copying the Draft ${e.sourceVersionId} would carry ${e.copyCount} of its ${e.sourceCount} "${e.table}" row(s) into the Commit. Nothing was changed. This is a bug in the Commit's copy (packages/core/services/db-version-copy.server.ts).`;

export class CommitCopyIncompleteError extends Data.TaggedError(
  "CommitCopyIncompleteError"
)<CopyIncompleteFields> {
  override get message() {
    return copyIncompleteMessage(this);
  }
}

/**
 * Commit refused: another Commit of this course already wears the name.
 * Checked inside the Commit's transaction, under the course lock, so two
 * Publishes of one name queued before either ran cannot both land — the
 * CLI's pre-enqueue check alone could not see the first one's name yet.
 */
interface NameTakenFields {
  repoId: string;
  name: string;
  existingVersionId: string;
}

const nameTakenMessage = (e: NameTakenFields) =>
  `Commit name "${e.name}" is already used by another Commit of this course (${e.existingVersionId})`;

export class CommitNameTakenError extends Data.TaggedError(
  "CommitNameTakenError"
)<NameTakenFields> {
  override get message() {
    return nameTakenMessage(this);
  }
}

export class CourseNameTakenError extends Data.TaggedError(
  "CourseNameTakenError"
)<{
  name: string;
  slug: string;
  message: string;
}> {}

export class SectionPathTakenError extends Data.TaggedError(
  "SectionPathTakenError"
)<{
  path: string;
  message: string;
}> {}

export class LessonPathTakenError extends Data.TaggedError(
  "LessonPathTakenError"
)<{
  path: string;
  message: string;
}> {}

export class LessonHasVideosError extends Data.TaggedError(
  "LessonHasVideosError"
)<{
  lessonId: string;
  title: string;
}> {
  override get message() {
    return lessonHasVideosMessage(this.title);
  }
}

export class VideoTitleTakenError extends Data.TaggedError(
  "VideoTitleTakenError"
)<{
  title: string;
  message: string;
}> {}

/**
 * A Clip Zoom was asked for on a Clip that cannot carry one — its recorded
 * scene is not a camera scene, or it has no recorded scene at all (clips
 * filmed before CVM captured scenes). Carries the human-facing reason built
 * by clipZoomIneligibilityMessage so every caller reports the same wall.
 */
export class ClipNotZoomableError extends Data.TaggedError(
  "ClipNotZoomableError"
)<{
  clipId: string;
  scene: string | null;
  message: string;
}> {}

/**
 * A cross-video `moveClipToVideo` refused because the Clip anchors Overlays.
 * An Overlay cannot move to another Video (GLOSSARY: Overlay) — its length and
 * the no-overlap rule are judged against its own Video's timeline — so a Clip
 * carrying any stays put until they are deleted.
 */
export class ClipCarriesOverlaysError extends Data.TaggedError(
  "ClipCarriesOverlaysError"
)<{
  clipId: string;
  overlayCount: number;
  message: string;
}> {}

/**
 * A Clip's Layers refused by `setClipLayers`: a Source Crop outside the frame,
 * a Placement with no area, a Landscape shape other than a Scene Layer at the
 * bottom, a Recording Session file the Clip has none of, and so on
 * (`clipLayersProblem`). Nothing is written.
 */
export class ClipLayersRefusedError extends Data.TaggedError(
  "ClipLayersRefusedError"
)<{
  clipId: string;
  message: string;
}> {}

/**
 * `splitClip` refused: the cut leaves a side empty, names a word the Clip
 * does not have, or leaves a side with no Layer. Nothing is written.
 */
export class ClipSplitRefusedError extends Data.TaggedError(
  "ClipSplitRefusedError"
)<{
  clipId: string;
  message: string;
}> {}

/**
 * A Clip's Layers write refused because they are no longer the Layers the
 * writer read: another command changed them in between. Nothing is written;
 * reading them again and redoing the edit is the fix (a lost update, #2598).
 */
export class ClipLayersChangedError extends Data.TaggedError(
  "ClipLayersChangedError"
)<{
  clipId: string;
  message: string;
}> {}

/**
 * An Agent Session upload (`cvm video agent-sessions set`) that broke a content
 * rule — a skill body or tool result, an absolute local path, a secret — or
 * whose Claude Code session id matched more than one Agent Session. The whole
 * upload is refused and nothing is stored; `reasons` names every problem.
 */
export class AgentSessionUploadRefusedError extends Data.TaggedError(
  "AgentSessionUploadRefusedError"
)<{
  reasons: ReadonlyArray<string>;
  message: string;
}> {}

/**
 * `cvm short post` refused: at least one Short named cannot be added to the
 * Posting Queue (a Landscape Video, a default title, no description, already
 * live in the queue, already Posted). Nothing is queued, not even the Shorts
 * that were fine; `refusals` names each refused Short and why.
 */
export class ShortPostRefusedError extends Data.TaggedError(
  "ShortPostRefusedError"
)<{
  refusals: ReadonlyArray<{ videoId: string; reason: string }>;
  message: string;
}> {}

/**
 * `cvm short move` or `cvm short unqueue` refused: a Short named is not in
 * the Posting Queue in a state the verb can change (it is Posting, or not in
 * the queue at all). Nothing is changed, not even the Shorts that were fine;
 * `refusals` names each refused Short and why.
 */
export class PostingQueueChangeRefusedError extends Data.TaggedError(
  "PostingQueueChangeRefusedError"
)<{
  refusals: ReadonlyArray<{ videoId: string; reason: string }>;
  message: string;
}> {}

export class LearningGoalSelfDependencyError extends Data.TaggedError(
  "LearningGoalSelfDependencyError"
)<{
  learningGoalId: string;
}> {
  override get message() {
    return `A Learning Goal cannot depend on itself (${this.learningGoalId})`;
  }
}

export class LearningGoalDependencyLoopError extends Data.TaggedError(
  "LearningGoalDependencyLoopError"
)<{
  dependentId: string;
  prerequisiteId: string;
  loop: ReadonlyArray<string>;
}> {
  override get message() {
    return `This dependency would close a loop: ${this.loop.join(" -> ")}`;
  }
}

export class LearningGoalDependencyCrossVersionError extends Data.TaggedError(
  "LearningGoalDependencyCrossVersionError"
)<{
  dependentId: string;
  prerequisiteId: string;
}> {
  override get message() {
    return `Learning Goals ${this.dependentId} and ${this.prerequisiteId} are in different Drafts or Commits`;
  }
}

export class LearningGoalArchivedError extends Data.TaggedError(
  "LearningGoalArchivedError"
)<{
  learningGoalId: string;
}> {
  override get message() {
    return `Learning Goal ${this.learningGoalId} is archived`;
  }
}

export class ChapterLearningGoalCrossCourseError extends Data.TaggedError(
  "ChapterLearningGoalCrossCourseError"
)<{
  chapterId: string;
  learningGoalId: string;
}> {
  override get message() {
    return `Learning Goal ${this.learningGoalId} is not in the Course of Chapter ${this.chapterId}`;
  }
}

export class AnimaticChapterRefusedError extends Data.TaggedError(
  "AnimaticChapterRefusedError"
)<{
  chapterId: string;
  message: string;
}> {}

export class NotAllowedError extends Data.TaggedError("NotAllowedError")<{
  action: string;
  courseId: string | null;
  user: string;
  reason?: string;
}> {
  override get message() {
    if (this.reason !== undefined) return this.reason;
    const where = this.courseId === null ? "" : ` on Course ${this.courseId}`;
    return this.action === "admin"
      ? `${this.user} is not allowed to do this: it is Admin-only`
      : `${this.user} is not allowed to ${this.action}${where}`;
  }
}

export class CourseMemberRefusedError extends Data.TaggedError(
  "CourseMemberRefusedError"
)<{
  courseId: string;
  user: string;
  reason: "not-a-person" | "already-a-member" | "not-a-member";
}> {
  override get message() {
    switch (this.reason) {
      case "not-a-person":
        return `${this.user} is not a Person; only a Person can be a Member`;
      case "already-a-member":
        return `${this.user} is already a Member of Course ${this.courseId}; use 'cvm course member set'`;
      case "not-a-member":
        return `${this.user} is not a Member of Course ${this.courseId}`;
    }
  }
}

export class LoginRequestLimitError extends Data.TaggedError(
  "LoginRequestLimitError"
)<{
  message: string;
}> {}

export class AgentRefusedError extends Data.TaggedError("AgentRefusedError")<{
  message: string;
}> {}

export class UserRefusedError extends Data.TaggedError("UserRefusedError")<{
  message: string;
}> {}

export type BranchRefusedReason =
  | "unknown"
  | "closed"
  | "name-taken"
  | "reserved-name"
  | "main-renamed"
  | "invalid-name"
  | "main"
  | "recording"
  | "branch-required"
  | "main-read-only";

export class BranchRefusedError extends Data.TaggedError("BranchRefusedError")<{
  courseId: string;
  branch: string;
  reason: BranchRefusedReason;
  openBranches: readonly string[];
}> {
  override get message() {
    const open = `Open Branches: ${this.openBranches.join(", ") || "none"}`;
    switch (this.reason) {
      case "unknown":
        return `Course ${this.courseId} has no Branch named "${this.branch}". ${open}.`;
      case "closed":
        return `Branch "${this.branch}" of Course ${this.courseId} is closed, so it takes no writes. ${open}.`;
      case "name-taken":
        return `Course ${this.courseId} already has an open Branch named "${this.branch}". ${open}.`;
      case "reserved-name":
        return `"${this.branch}" is reserved for the Main Branch; name your Branch something else.`;
      case "invalid-name":
        return `"${this.branch}" is not a Branch name: use 1 to 100 letters, digits, ".", "_", "-" or "/", starting with a letter or digit.`;
      case "main":
        return `The Main Branch of Course ${this.courseId} is never deleted.`;
      case "main-renamed":
        return `The Main Branch of Course ${this.courseId} is never renamed.`;
      case "recording":
        return `Branch "${this.branch}" of Course ${this.courseId} has a Recording Session still recording on one of its Videos, so it is not closed: stop the recording first. ${open}.`;
      case "branch-required":
        return `A write to Course ${this.courseId} names its Branch: pass --branch <name>. main has no Draft, so nothing writes to it but a merged Change Request. ${open}.`;
      case "main-read-only":
        return `main is read-only: it has no Draft, and moves only by merging a Change Request. Write to one of Course ${this.courseId}'s Branches instead (--branch <name>), or create one with 'cvm branch create --course ${this.courseId} <name>'. ${open}.`;
    }
  }
}

export type BranchUpdateRefusedReason =
  "main" | "up-to-date" | "uncommitted-changes" | "pending-merge";

export interface BranchUpdateConflict {
  readonly id: string;
  readonly kind: string;
  readonly lineageId: string;
  readonly label: string;
  readonly field: string;
  readonly base: string | null;
  readonly ours: string | null;
  readonly theirs: string | null;
}

export class BranchUpdateRefusedError extends Data.TaggedError(
  "BranchUpdateRefusedError"
)<{
  courseId: string;
  branch: string;
  reason: BranchUpdateRefusedReason;
  uncommittedChanges: number;
  conflicts: readonly BranchUpdateConflict[];
}> {
  override get message() {
    switch (this.reason) {
      case "main":
        return `Update from main runs on a Branch, not on main itself: name one with --branch.`;
      case "up-to-date":
        return `Branch "${this.branch}" is up to date: main has not moved since its Merge Base.`;
      case "uncommitted-changes":
        return `Branch "${this.branch}" has ${this.uncommittedChanges} uncommitted change(s). Commit them first ('cvm course commit --branch ${this.branch}'), then update from main.`;
      case "pending-merge":
        return `Branch "${this.branch}" is still merging an earlier Update from main: ${this.conflicts.length} Conflict(s) unresolved (listed in conflicts). Resolve them ('cvm conflict resolve'), Commit, then update again.`;
    }
  }
}

export type ConflictRefusedReason =
  "main" | "unknown" | "resolved" | "value" | "unwritable";

export class ConflictRefusedError extends Data.TaggedError(
  "ConflictRefusedError"
)<{
  courseId: string;
  branch: string;
  conflictId: string;
  reason: ConflictRefusedReason;
  detail: string;
}> {
  override get message() {
    switch (this.reason) {
      case "main":
        return `Conflicts live on a Branch, never on main: name one with --branch.`;
      case "unknown":
        return `Branch "${this.branch}" has no unresolved merge with a Conflict ${this.conflictId}: 'cvm conflict list --branch ${this.branch}' lists them.`;
      case "resolved":
        return `Conflict ${this.conflictId} on Branch "${this.branch}" is already resolved.`;
      case "value":
      case "unwritable":
        return `Conflict ${this.conflictId} can't be resolved that way: ${this.detail}. Nothing was written.`;
    }
  }
}

export class UnresolvedConflictsError extends Data.TaggedError(
  "UnresolvedConflictsError"
)<{
  courseId: string;
  branch: string;
  unresolved: number;
}> {
  override get message() {
    return `Branch "${this.branch}" has ${this.unresolved} unresolved Conflict(s) from Update from main. Resolve each ('cvm conflict list --branch ${this.branch}', then 'cvm conflict resolve'), then Commit: that Commit is the merge.`;
  }
}

export class OffTargetBranchError extends Data.TaggedError(
  "OffTargetBranchError"
)<{
  courseId: string;
  versionId: string;
  fromBranch: string;
  branch: string;
  targetDraftId: string;
}> {
  override get message() {
    return `This write names a row of Branch "${this.fromBranch}" (in ${this.versionId}), and Branch "${this.branch}" has no row of the same Lineage to write instead. Nothing was written.`;
  }
}

export {
  ChangeRequestRefusedError,
  type ChangeRequestConflict,
  type ChangeRequestRefusedReason,
} from "./change-request-errors.js";
