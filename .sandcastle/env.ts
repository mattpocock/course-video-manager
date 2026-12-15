import { log } from "./log";

export type SandcastleEnvName =
  | "BASE_REF"
  | "BRANCH"
  | "CLAUDE_CODE_OAUTH_TOKEN"
  | "GH_REPO"
  | "ISSUE_NUMBER"
  | "ISSUE_TITLE"
  | "OUTPUT_DIR"
  | "PRD_NUMBER"
  | "PRD_TITLE"
  | "PR_NUMBER"
  | "SUB_ISSUE_NUMBER"
  | "SUB_ISSUE_TITLE";

export const readEnv = (name: SandcastleEnvName): string | undefined =>
  process.env[name];

export const requiredEnv = (name: SandcastleEnvName): string => {
  const value = process.env[name];
  if (!value) {
    log.error(`Missing required env var: ${name}`);
    process.exit(1);
  }
  return value;
};
