## Agent skills

### Backlog

Issues and PRDs live as GitHub issues in `mattpocock/course-video-manager`, managed via the `gh` CLI. See `docs/agents/backlog.md`.

### Landing a change

Every code change lands through a PR from a fresh worktree, merged once `check` is green on an up-to-date branch. Read `docs/agents/merging.md` before you start a change, and again before you merge.

### Triage labels

Canonical defaults, except `ready-for-agent` is spelled `Sandcastle` in this repo. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: `GLOSSARY.md` at the repo root. See `docs/agents/domain.md`.

### Decisions

Recorded in [mattpocock/personal-wiki](https://github.com/mattpocock/personal-wiki), the source of truth for why the code is shaped as it is. When the user settles a choice, or you make one for them, **record** it. Before you record a decision or merge a PR, read `docs/agents/decisions.md`.

### Verifying a change in the real app

`.claude/skills/verify-cvm/` drives the app in a browser against a per-run clone of Matt's data — writes allowed, never production — and leaves a **Write Ledger** of what it modified. Use it to reproduce a UI bug, too.

**Any change with a visible effect in the UI is checked in the browser with verify-cvm before you open the PR.** Passing tests and a green `check` do not replace it. If the skill isn't loaded (say you were launched from another repo), read `.claude/skills/verify-cvm/SKILL.md` directly and follow it. The PR body states what you clicked and what you saw, with screenshots or the evidence path. A change with no UI effect says so in one line — `No UI change` — instead.

### What the running server printed

`pnpm dev` and `pnpm start` tee their output to `.data/logs/`, one file per
run: `dev-<timestamp>-<pid>.log`. Read the current run with `tail -100
.data/logs/dev-latest.log`, which is a symlink to the run that started last,
and `ls -t .data/logs/dev-*.log` when several dev servers are up and you need a
different one. Runs are kept for a day. Read them when a page throws at
runtime, when the server dies, or to confirm a fix loads: the stack that killed
the process is there and in no test, build artifact or table.
`scripts/run-with-log.sh` is the wrapper. The background-jobs **Sidecar**
(`apps/local/sidecar/`, started by the same `pnpm dev`) prints one JSON object
per line into that log, and also keeps every Job's lines in
`.data/logs/jobs/<job id>.jsonl` — read that file for why a Job failed.

**Slow requests.** Every `makeLoader`/`makeAction` request that takes over 2s
prints one `[cvm-slow-request]` line into the same log, and into `server.log`
on a verify-cvm run:
`{"route":"/api/courses/…/duplicate","method":"POST","ms":3412,"dbStatements":820,"outcome":"ok"}`.
`route` is the URL path, `dbStatements` is how many SQL statements that request
sent, and `outcome` is `threw` for an error or a thrown redirect. A high
`dbStatements` means a row-by-row DB loop, which no static guard can see, so
the route is a candidate for a Job ([ADR 0032](https://github.com/mattpocock/personal-wiki/issues/1010)). List them with
`grep -h cvm-slow-request .data/logs/dev-*.log`. SSE answers, the Job Event
stream and the teleprompter poll are left out. The threshold is in
`apps/local/app/services/slow-request-log.server.ts`.

### Repository layout

A Turborepo monorepo. Two apps: `apps/local` is today's application, and `apps/remote` is the deployed RPC API (a Hono app on Vercel — see [apps/remote/README.md](./apps/remote/README.md)). Three workspace packages under `packages/`:

- `packages/core` — the domain database (the schema, the `DrizzleService`, every `db-*` service and `CourseWriteService`), and every piece of SQL in the repo. Also holds the pure domain logic both apps share, under `features/` (Clip Zoom, Overlay Kind, Bullet Panel, Overlay Transform); `apps/local` reaches those through one-off `@/features/videos/*` aliases in its tsconfig.
- `packages/lucide-icons` — the vendored, append-only lucide icon-node table, plus the tldraw path transpiler behind its own entry point. A top-level package because it has consumers on both sides of the repo: `apps/local` and `packages/overlay-renderer`.
- `packages/overlay-renderer` — the standalone Remotion renderer for Overlay content (Definition Cards, Bullet Panels) and the vertical Shorts overlay. `apps/local` shells out to its built `bin.mjs` rather than importing its render path, so it is EXCLUDED from every root turbo filter (`--filter=!@cvm/overlay-renderer`) and has its own `test`/`typecheck` scripts to run from its own directory.

Neither `packages/core` nor `apps/remote` may import anything filesystem-bound — see their READMEs.

### Testing

Two tiers — don't run a package's full suite by hand. While iterating, run only the specific test file(s) that cover your change, directly via `pnpm --filter <package> test -- path/to/thing.test.ts`; the full unfiltered suite runs in CI on every PR (`.github/workflows/test.yml`), so targeting locally never leaves a change unverified. See `docs/agents/testing.md` for the mechanics; DB-backed tests need Docker Desktop running (one shared `cvm-test-postgres` container, [ADR 0046](https://github.com/mattpocock/personal-wiki/issues/1025)). That file is how to RUN them; [`docs/TESTING_STANDARDS.md`](./docs/TESTING_STANDARDS.md) is how to WRITE them — mock at system boundaries only, never an internal collaborator.

**Windows processes.** Before any script, harness or test starts a Windows-side process (`ffmpeg.exe`, PowerShell, any `.exe`), it calls `guardWindows()` from `apps/local/scripts/windows-guard.ts` and starts the process through it. From a shell, use `pnpm --filter @cvm/local windows-guard -- <exe> [args…]`. The guard refuses while Matt's recorder or OBS is running, and it runs everything at Idle priority on cores 6–9. See CODING_STANDARDS.md, "Background work".

### Checks

`pnpm run check` runs everything CI runs (`check:static` then `test`; CI runs the same scripts as parallel jobs — see the header of `.github/workflows/test.yml`): typecheck (TypeScript 7 `tsc`, patched by `effect-tsgo patch` in `prepare` so it also reports the Effect diagnostics — see the Effect section of `CODING_STANDARDS.md`; `check:effect-tsc` fails if the patch is missing), oxlint (type-aware, so it needs `oxlint-tsgolint`) and its canary, package boundaries, the file guards, then the unfiltered test suite (`.github/workflows/test.yml`). Pre-commit runs the fast half. Each guard in `scripts/` takes `--all` to sweep every tracked file instead of the staged ones. Oxlint **gates**: every rule is an error, and `pnpm run lint` (`scripts/lint-ratchet.ts`, also run on staged files in pre-commit) fails any (file, rule) count above `lint-baseline.json`, the shrink-only record of violations that predate a rule. A fix passes without touching the baseline; `node scripts/lint-ratchet.ts --write` lowers it, and `--introduce <rule>` records a rule's existing violations in the PR that switches it on. `apps/remote` reads `@cvm/core`'s types from its build, so linting any of its files fails, before counting, while `packages/core/dist` is missing or older than a core source: `pnpm --filter @cvm/core build` (a cached `pnpm run typecheck` restores nothing over a present `dist`). The repo's own rules are the Oxlint plugin in `lint/`. An escape hatch (a disable directive, `@ts-expect-error`, an `@effect-diagnostics` directive) fails `local/allowed-directives` unless `lint/allowed-directives.json` lists it for its file with a reason, and that file needs the owner's review: fix the code instead. `check:allowed-directives` also fails a directive that silences that rule itself, and an entry whose directive is gone from its file. The Effect rules in each package's `tsconfig.json` keep the older policy: only those that encode a documented standard are errors, and their warnings are a backlog cleared by hand. `typescript`, `@effect/tsgo` and `oxlint-tsgolint` are pinned exactly and move together; dependency-cruiser still needs the TS 5 JS API, which a `pnpm.packageExtensions` entry gives it.

### Formal specs

`specs/tla/` holds TLA+ specs of the Planning Diagram: `PlanningDiagram.tla` (Learning Goal membership in Lessons) and `PlanningSync.tla` (tabs, the Rev, revalidating on focus). Each `.cfg` is one model. `pnpm tla:check` runs TLC on the fast set, every model but the full `PlanningDiagram.cfg` (about a minute); `pnpm tla:check --full` runs them all (about 25 minutes). Both need Java. CI (`.github/workflows/tla.yml`) runs on a PR or push to main that changes the specs or the code they model: the fast set on each PR, plus the full set on a PR that touches `PlanningDiagram.tla` or membership code (box placements, lesson box upkeep, lesson membership, goal containment, `lessonOnDrop`), and the full set on main. **Before you change Planning Diagram membership or sync code, change the spec to match and get `pnpm tla:check` green. Before a PR that changes Learning Goal membership, get `pnpm tla:check --full` green.**

### Coding standards

[`CODING_STANDARDS.md`](./CODING_STANDARDS.md) — Effect and config, function signatures, types, entity actions, React Router data flow, keyboard shortcuts, front-end state, interface design, testing. Read it while writing code, not only while reviewing it: "every `any` is a leak" binds the hand that writes the cast. It sits at the repo root rather than in `.sandcastle/` for that reason. Longer detail is one level down, in `docs/` (`TESTING_STANDARDS.md`, `EFFECT_STANDARDS.md`, `DRAFT_GUARD.md`, `KEYBOARD_SHORTCUTS.md`, `FRONTEND_STATE.md`).

### Deep-module packages

Packages under `apps/local/app/packages/` are deep modules — import only through a package's entry points (its root files); everything in `lib/`/`tests/` is private. See [apps/local/app/packages/README.md](./apps/local/app/packages/README.md) before adding or importing one. `packages/lucide-icons` is the same idea promoted to a workspace package: its entry points are `index.ts`, `generator.ts` and `tldraw.ts` (exactly its `exports` map), and it carries its own `.dependency-cruiser.cjs`. `pnpm run lint:boundaries` fans out to every package's own check (it runs in pre-commit alongside `typecheck`), so it enforces all of that plus `packages/core` staying filesystem-free.

### cvm CLI

`cvm` is a read-mostly CLI (source in `apps/local/app/cli/`) that exposes this project's domain data to agents. It reaches that data over HTTP through `apps/remote`, authenticated with a bearer token (`CVM_API_URL` + `CVM_API_TOKEN`) — **there is one transport**, used by the author's invocations and an agent's alike; do not add an in-process fallback. Every verb group goes through it, so `cvm` needs no `DATABASE_URL` (only `course publish`, which runs the publish pipeline in-process on the author's machine, and `admin login-link`, the first sign-in's bootstrap, still read one). Every request states the **Schema Version** its checkout was built against and a mismatch is refused outright (exit 6) — migrations are applied by the `apps/remote` deploy alone, and are additive-only. Fourteen commands are **local-only** and refuse on any other machine before doing any work (exit 7, `LocalOnlyCommandError`): `cvm file`, `cvm footage` (all but `footage stats`, which reads only the database), `cvm clip-mockup`, `cvm diagram`, `cvm course readiness`, `cvm course publish`, `cvm course duplicate`, `cvm short render`, `cvm short post`, `cvm short move`, `cvm short unqueue`, `cvm clip frame`, `cvm video export` and `cvm admin login-link`; the author's machine declares itself with `CVM_LOCAL_MACHINE`. See [ADR 0025](https://github.com/mattpocock/personal-wiki/issues/1003). A worktree is never the author's machine: **to check a `cvm` change, run it with `verify.sh cvm <run> <args…>`** (verify-cvm skill), which runs the real `cvm` against that run's clone and its own loopback API — never mock the gates. Adding a service method is one `.post` in `apps/remote/routes/<noun>.ts` and one `rpcMethod` line in `apps/local/app/cli/rpc-layer.ts`; the route table, the service signature and the argument order are each checked by the build. Most nouns are read-only; the write-capable ones are `learning-goal` (create/update/move/set-lesson/delete — a Course's first planning artifact, in one Lesson or none; `set-lesson` puts it in a Lesson or, with `--none`, takes it out), `clip-mockup` (add/update/move/delete — a Video's **Animatic**: one still image and one spoken line per moment, decided before filming, each a placeholder in the Video's timeline for the Clip to be filmed there, sharing one order with its Clips and Chapters, its Chapter being the one above it: `add`/`move` take `--before`/`--after` any Clip, Chapter or Clip Mockup id, or `--chapter`; `--at` counts Clip Mockups only), `chapter` (add/update/move/delete — archiving one leaves its Clips and Clip Mockups in place, under the Chapter above), `clip-mockup-comment` (add/update/delete — the author's notes on a Clip Mockup or a Chapter, shown on the teleprompter; not local-only, hard delete), `section` (create/rename/move/archive), `lesson` (create/update/move/archive), `video` (create/move/update/archive/unarchive; clear-animatic — Clear Animatic, archiving every active Clip Mockup of a filmed Video, Draft only; export — enqueues the Sidecar's `export` Job, the Export button's, and prints the Exported Video's path; a Video has at most one live export Job, so a second request joins it; `--no-wait`, `--timeout <s>`), `file` (add/delete), `pitch` (create/update — deprecated by [ADR 0064](https://github.com/mattpocock/personal-wiki/issues/1045): each write prints a warning on stderr and still runs), `diagram` (create — an agent's draft of a new Diagram in the simple shape format: one drawing or a batch, each kept as a Preserved Snapshot with the first restored to the head, each drawn to a PNG through the running app; `snapshot add` — one more Preserved Snapshot restored to the head, an unheld head preserved first; `cvm diagram render <snapshotId>` draws a stored snapshot), `diagram-layout` (set/colour — one box's position in a Course's **Diagram Layout**, or a Section's colour, named by row id or Lineage; last write wins, no Rev), `course` (update — sets the Course Role with `--role`, the split `cvm footage stats` reports Finished Minutes by; commit — records the `--branch` Branch's Draft as a named Commit, releasing nothing; publish — releases main's head; duplicate — enqueues the Sidecar's `duplicate-course` Job, the Duplicate Course modal's, copying the `--branch` Branch, else main's head, else the `draft` Branch, else an empty Course; its read-only `course validate` prints the Draft's Planning Flags as NDJSON, the same flags the Planning Diagram shows) and `short` (render — enqueues the Sidecar's vertical render of a Short and prints the finished file; post — adds Shorts to the **Posting Queue**, with `--dry-run`; `short queue` lists when each goes out; `short move` reorders a Queued Short, `short unqueue` takes Shorts off) and `commit` (revert — undoes any Commit on main through a new `revert-…` Branch and a Change Request; `main` moves only when it merges) and `user` (create/login-link/deactivate/reactivate/admin — an Admin, as a Person, adds a Person and is handed a **Login Link** to pass on by hand; there is no email), each reusing its operations service's write methods. Every Course write names its Branch with the global `--branch <name>`: `main` has no Draft (#3040), so a write without `--branch`, or with `--branch main`, is refused (exit 3) with the Course's open Branches; reads without it read main's head. Writes are immediate (no confirmation/dry-run) and flags come before the positional `<id>`. More nouns may gain writes over time. Its `--help` text is a domain-teaching document written in ubiquitous-language terms drawn from `GLOSSARY.md`. **Keep the cvm help text and `GLOSSARY.md` in sync manually** — when domain vocabulary or entity fields change in `GLOSSARY.md`, update the corresponding noun/verb help in `apps/local/app/cli/commands/*.ts` and the root help in `apps/local/app/cli/index.ts`.
