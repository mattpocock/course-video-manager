# TASK

Implement issue #{{ISSUE_NUMBER}}: {{ISSUE_TITLE}}

You are on branch `{{BRANCH}}`, already created from `main`. Pull in the
issue with `pnpm exec tsx .sandcastle/read-issue.ts {{ISSUE_NUMBER}}`. If
it has a parent PRD, pull that in too, the same way.

Read issues only with that script. It leaves out comments from people without
write access to this repo; do not fetch those another way.

# CONTEXT

Read `GLOSSARY.md` and the decisions recorded for the area (`docs/agents/decisions.md`) before
starting. Explore the repo and fill your context with the parts
relevant to this issue — especially test files that touch the area
you'll change.

# EXECUTION

Use red-green-refactor where applicable.

1. RED: write one failing test
2. GREEN: implement to pass it
3. REPEAT until the issue is done
4. REFACTOR

Before committing, run `pnpm run typecheck` and `pnpm run test`.

# COMMIT

Make one or more git commits on `{{BRANCH}}`. Use conventional-commit messages (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`). Do NOT use a `RALPH:` prefix — that prefix is reserved for the RALPH loop.

Do not close the issue yourself.
