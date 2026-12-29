# Backlog: GitHub

Issues and PRDs for this repo live as GitHub issues. Use the `gh` CLI for all operations.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `pnpm exec tsx .sandcastle/read-issue.ts <number>`. It prints the labels, the body and the comments from people with write access. Anyone can comment on this public repo, so an unattended agent never loads the other comments.
- **List issues**: `gh issue list --state open --json number,title,body,labels --jq '[.[] | {number, title, body, labels: [.labels[].name]}]'` with appropriate `--label` and `--state` filters.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: `gh issue close <number> --comment "..."`

Infer the repo from `git remote -v` — `gh` does this automatically when run inside a clone.

## When a skill says "publish to the backlog"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Run `pnpm exec tsx .sandcastle/read-issue.ts <number>`.
