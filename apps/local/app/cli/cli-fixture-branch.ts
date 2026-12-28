export const FIXTURE_BRANCH = "draft";

const namesBranch = (argv: ReadonlyArray<string>) =>
  argv.some((arg) => arg === "--branch" || arg.startsWith("--branch="));

export const onBranch = (
  argv: ReadonlyArray<string>,
  branch: string | null
): ReadonlyArray<string> =>
  branch === null || namesBranch(argv) ? argv : ["--branch", branch, ...argv];
