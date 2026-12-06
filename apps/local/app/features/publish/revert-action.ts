export interface RevertTarget {
  readonly headId: string;
  readonly headName: string;
  readonly parentName: string;
}

export interface RevertActionInput {
  readonly target: RevertTarget | null;
  readonly draftHasChanges: boolean;
  readonly publishInProgress: boolean;
  readonly publishRunning: boolean;
  readonly reverting: boolean;
}

export type RevertAction =
  | { readonly kind: "hidden" }
  | {
      readonly kind: "shown";
      readonly label: string;
      readonly enabled: boolean;
      readonly blocked: string | null;
    };

const blockedBy = (input: RevertActionInput): string | null => {
  if (input.publishInProgress || input.publishRunning) {
    return "A Publish is in progress. Revert once it has finished.";
  }
  if (input.draftHasChanges) {
    return "The Draft has uncommitted changes, and a Revert rewrites the Draft. Commit them first.";
  }
  return null;
};

export const decideRevertAction = (input: RevertActionInput): RevertAction => {
  if (input.target === null) return { kind: "hidden" };
  const blocked = blockedBy(input);
  return {
    kind: "shown",
    label: input.reverting ? "Reverting…" : `Revert ${input.target.headName}…`,
    enabled: blocked === null && !input.reverting,
    blocked,
  };
};

export type PublishPageRevertResult =
  | { readonly reverted: { readonly id: string; readonly name: string } }
  | { readonly refused: string };
