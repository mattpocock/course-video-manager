/**
 * THE PUBLISH BUTTON.
 *
 * The publish page releases main's head Commit as it stands: main has no
 * Draft (#3040), so there is nothing to Commit first. This pure function
 * decides what the button says and whether it can be pressed.
 */

import type { PublishStatus } from "@cvm/core/services/commit";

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
      ? `This Commit has ${lintCount} course ${lintCount === 1 ? "warning" : "warnings"}. Fix ${lintCount === 1 ? "it" : "them"} on a Branch and merge its Change Request.`
      : activeClipMockupVideos.length > 0
        ? `${activeClipMockupVideos.length === 1 ? "A Video in this Commit still has" : "Videos in this Commit still have"} active Clip Mockups: ${activeClipMockupVideos.map((video) => video.title).join(", ")}. Clear Animatic on a Branch and merge its Change Request.`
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
