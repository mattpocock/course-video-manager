export const FIXTURE_BRANCH = "draft";

const namesBranch = (argv: ReadonlyArray<string>) =>
  argv.some((arg) =>
    ["--branch", "--commit"].some(
      (flag) => arg === flag || arg.startsWith(`${flag}=`)
    )
  );

export const onBranch = (
  argv: ReadonlyArray<string>,
  branch: string | null
): ReadonlyArray<string> =>
  branch === null || namesBranch(argv) ? argv : ["--branch", branch, ...argv];

export const withFixtureBranch = (
  argv: ReadonlyArray<string>,
  branch: string | null = FIXTURE_BRANCH
) => {
  const injected = branch !== null && !namesBranch(argv);
  return {
    argv: onBranch(argv, branch),
    stderr: (stderr: string) =>
      injected
        ? stderr
            .split("\n")
            .filter((line) => line !== `branch: ${branch}`)
            .join("\n")
        : stderr,
  };
};
