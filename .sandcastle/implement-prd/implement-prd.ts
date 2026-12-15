import * as sandcastle from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
import * as path from "node:path";
import { log } from "../log";
import { requiredEnv } from "../env";

const PRD_NUMBER = requiredEnv("PRD_NUMBER");
const PRD_TITLE = requiredEnv("PRD_TITLE");
const SUB_ISSUE_NUMBER = requiredEnv("SUB_ISSUE_NUMBER");
const SUB_ISSUE_TITLE = requiredEnv("SUB_ISSUE_TITLE");
const BRANCH = requiredEnv("BRANCH");

const result = await sandcastle.run({
  name: `implement-prd-#${PRD_NUMBER}-sub-#${SUB_ISSUE_NUMBER}`,
  agent: sandcastle.claudeCode("claude-opus-5", {
    env: {
      CLAUDE_CODE_OAUTH_TOKEN: requiredEnv("CLAUDE_CODE_OAUTH_TOKEN"),
    },
  }),
  sandbox: noSandbox(),
  logging: { type: "stdout" },
  promptFile: path.join(import.meta.dirname, "prompt.md"),
  promptArgs: {
    PRD_NUMBER,
    PRD_TITLE,
    SUB_ISSUE_NUMBER,
    SUB_ISSUE_TITLE,
    BRANCH,
  },
});

// No "did this produce commits?" check: a sub-issue's work may already have
// been completed by a previous iteration, in which case the agent legitimately
// produces zero new commits and we still want the workflow to proceed (close
// the sub-issue, advance to the next one).

log.info(`\nImplementation finished for sub-issue #${SUB_ISSUE_NUMBER}.`);
log.info(`  commits this run: ${result.commits.length}`);
