/**
 * THE PUBLISH BUTTONS.
 *
 * The publish page releases by Commit and Publish, or by Publishing the head
 * Commit as it stands. These pure functions decide what each button says and
 * whether it can be pressed. The **Autofill** is a
 * hidden part of Commit and Publish (ADR 0024 (mattpocock/personal-wiki#1002), amended): pressing Publish starts the Autofill
 * first when there are **Autofill Candidates**, and the Publish waits on it.
 * So the blockers the Autofill will clear never disable the button — only the
 * ones it leaves behind do, and those are the author's work.
 */

import type { PublishStatus } from "@cvm/core/services/commit";

export type PublishAction =
  /** A Publish left in progress — the reconcile banner owns the page. */
  | { readonly kind: "hidden" }
  | {
      readonly kind: "publish";
      readonly label: string;
      readonly enabled: boolean;
    };

export interface PublishActionInput {
  /** A Publish left in progress is waiting to be reconciled. */
  readonly publishInProgress: boolean;
  /**
   * Anything in **Publish Readiness** that refuses a release and that the
   * Autofill will not clear (`splitAutofillClearable`'s `mine`).
   */
  readonly hasBlockers: boolean;
  /** A Published Commit always carries a description. */
  readonly hasVersionDescription: boolean;
  readonly autofillRunning: boolean;
  readonly publishRunning: boolean;
}

const runningLabel = (input: PublishActionInput) => {
  if (input.autofillRunning) return "Filling…";
  if (input.publishRunning) return "Publishing…";
  return "Commit and Publish";
};

export const decidePublishAction = (
  input: PublishActionInput
): PublishAction => {
  // A Publish left in progress is the only decision on the page: a second
  // Publish would be refused by the one-in-progress rule anyway.
  if (input.publishInProgress) return { kind: "hidden" };

  // The label always describes what the button WOULD do, even when it can't.
  return {
    kind: "publish",
    label: runningLabel(input),
    enabled:
      !input.hasBlockers &&
      input.hasVersionDescription &&
      !input.publishRunning &&
      !input.autofillRunning,
  };
};

export type HeadPublishAction =
  | { readonly kind: "hidden" }
  | {
      readonly kind: "publish-head";
      readonly label: string;
      readonly enabled: boolean;
      readonly blocked: string | null;
    };

export interface HeadPublishActionInput {
  readonly head: {
    readonly name: string;
    readonly lintCount: number;
    readonly activeClipMockupVideos: ReadonlyArray<{ readonly title: string }>;
  } | null;
  readonly publishInProgress: boolean;
  readonly autofillRunning: boolean;
  readonly publishRunning: boolean;
}

export const decideHeadPublishAction = (
  input: HeadPublishActionInput
): HeadPublishAction => {
  if (input.head === null || input.publishInProgress) return { kind: "hidden" };
  const { name, lintCount, activeClipMockupVideos } = input.head;
  const blocked =
    lintCount > 0
      ? `This Commit has ${lintCount} course ${lintCount === 1 ? "warning" : "warnings"}. Fix ${lintCount === 1 ? "it" : "them"} in the Draft, then Commit and Publish.`
      : activeClipMockupVideos.length > 0
        ? `${activeClipMockupVideos.length === 1 ? "A Video in this Commit still has" : "Videos in this Commit still have"} active Clip Mockups: ${activeClipMockupVideos.map((video) => video.title).join(", ")}. Clear Animatic in the Draft, then Commit and Publish.`
        : null;
  return {
    kind: "publish-head",
    label: `Publish ${name}`,
    enabled:
      blocked === null && !input.publishRunning && !input.autofillRunning,
    blocked,
  };
};

export const describePublishStatus = (status: PublishStatus): string => {
  switch (status) {
    case "none":
      return "never Published";
    case "in_progress":
      return "Publish in progress";
    case "landed":
      return "Published";
    case "failed":
      return "last Publish failed: Publish it again";
  }
};
