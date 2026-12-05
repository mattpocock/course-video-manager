export interface CommitActionInput {
  readonly name: string;
  readonly committing: boolean;
  readonly publishRunning: boolean;
}

export interface CommitAction {
  readonly label: string;
  readonly enabled: boolean;
}

export const decideCommitAction = (input: CommitActionInput): CommitAction => ({
  label: input.committing ? "Committing…" : "Commit",
  enabled:
    !input.committing && !input.publishRunning && input.name.trim().length > 0,
});

export type PublishPageCommitResult =
  | { readonly committed: { readonly id: string; readonly name: string } }
  | { readonly refused: string };
