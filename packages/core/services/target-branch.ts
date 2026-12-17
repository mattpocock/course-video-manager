import { Context, Effect, Option } from "effect";
import { MAIN_BRANCH_NAME } from "./commit.js";

export interface BranchReport {
  readonly landedOn: Set<string>;
  readonly notes: string[];
}

export interface TargetBranchRequest {
  readonly name: string;
  readonly report: BranchReport;
}

export class TargetBranch extends Context.Tag("TargetBranch")<
  TargetBranch,
  TargetBranchRequest
>() {
  static readonly named = (name: string): TargetBranchRequest => ({
    name,
    report: { landedOn: new Set(), notes: [] },
  });
}

export const targetBranch = Effect.serviceOption(TargetBranch);

export const readBranchName = Effect.map(targetBranch, (target) =>
  Option.match(target, {
    onNone: () => MAIN_BRANCH_NAME,
    onSome: (t) => t.name,
  })
);

export const reportLanding = (branch: string) =>
  Effect.map(targetBranch, (target) => {
    if (Option.isSome(target)) target.value.report.landedOn.add(branch);
  });

export const reportNote = (note: string) =>
  Effect.map(targetBranch, (target) => {
    if (Option.isSome(target)) target.value.report.notes.push(note);
  });
