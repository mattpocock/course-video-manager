# Course Video Manager

The Course Video Manager (CVM) is the author's tool for planning, filming and
publishing video courses. A **Course** is a set of **Sections**, **Lessons**
and **Videos**; each Section has **Learning Goals**, and the **Planning
Diagram** draws them and the dependencies between them. On the filming
machine it also records takes, edits and exports Videos, and posts them.
`GLOSSARY.md` defines every term.

There are two ways to run it. Pick one before you start:

- **Planning only (any machine, no footage):** Courses, their structure,
  Learning Goals, the Planning Diagram and API Tokens. Nothing records,
  exports or posts. This is the profile for a laptop.
- **Full filming rig:** everything. This is the author's desktop, with the
  footage drives, the recorder and the background-jobs **Sidecar**.

Which one a machine runs is its **Profile**, set by `CVM_PROFILE`.

## Before either: the database credential

The app talks straight to the course database through `DATABASE_URL`. In
day-to-day use that is **the production database**, so `DATABASE_URL` is a
production credential: only the owner provides it, and it never goes in a
commit, an issue or a chat. Give each extra machine (a laptop) **its own
credential** that the owner can revoke alone, not a copy of the desktop's.

Two rules hold on every machine:

- Never run `pnpm db:migrate` (or `drizzle-kit push`) against production.
  Merging a migration PR applies it; see [Database migrations](#database-migrations).
- Never set `CVM_LOCAL_MACHINE` anywhere but the filming rig. It tells the
  `cvm` CLI that this is the author's machine.

`.env` lives at the workspace root: one file for the whole monorepo, which is
also where `cvm` looks for it. `.env.example` documents every variable.

## Planning only (any machine, no footage)

You need Linux, or Windows with WSL2 (Ubuntu), Node 22 and git. No GPU,
footage drives, ffmpeg, Docker or Windows tools are used.

1. Clone the repo and install. `corepack` gives you the pnpm version the repo
   pins (`packageManager`: pnpm 9.12.3). The environment variable stops
   `onnxruntime-node` downloading its CUDA build, which needs a GPU this
   profile never uses (only the filming rig's Clip Mockup voice runs on it):

   ```sh
   git clone https://github.com/mattpocock/course-video-manager.git
   cd course-video-manager
   corepack enable
   npm_config_onnxruntime_node_install_cuda=skip pnpm install
   ```

2. Create `.env` at the repo root with two variables, replacing the
   placeholder with the credential itself:

   ```sh
   DATABASE_URL=<the credential the owner gave this machine>
   CVM_PROFILE=planning
   ```

   That is all the planning profile needs. Optional extras:
   `TLDRAW_LICENSE_KEY` (without it tldraw shows its watermark) and
   `PLANNING_SEED_GRAPH` (a JSON file of Learning Goal dependencies to seed the
   Planning Diagram with). Leave out every filming, export and posting
   variable, and `CVM_LOCAL_MACHINE`.

3. Start it:

   ```sh
   pnpm dev
   ```

   and open <http://localhost:5173>.

What you'll see:

- The sidebar shows only Search, Deliverables, Courses (with Archived Courses)
  and API Tokens, and a small "Planning profile" note sits at the bottom of
  the page.
- A Course's page shows its Sections, Lessons and Learning Goals, and edits
  them. Its Planning Diagram is at `/courses/<course id>/planning`.
- Any other page, and every API route behind filming, Footage, exports,
  publishing and posting, answers "Not available on the planning profile"
  (a 404). The server enforces this, not only the sidebar.
- In the terminal, the Sidecar and the Stream Deck forwarder each print one
  "not started: CVM_PROFILE=planning" line and step aside. That is expected:
  a planning machine never runs background Jobs, so it can never take the
  Sidecar's lease from the filming rig.

Worth knowing:

- Courses, Sections and Learning Goals are shared with every other machine,
  because they live in the database. Two machines editing the same Learning
  Goal at once is last-write-wins.
- The Planning Diagram's arrows and layout are kept in this browser
  (localStorage), so they are not shared between machines.
- `STORAGE_ROOTS` is not needed. Without it, nothing counts as exported.
- An unknown `CVM_PROFILE` value stops the app at startup, naming the value.
  Unset means the full profile.

## Full filming rig

The author's desktop: Windows with WSL2 (Ubuntu), Node 22, `corepack enable`
and `pnpm install` as above, the footage drives mounted in WSL, and Docker
Desktop with WSL integration for the test database. Leave `CVM_PROFILE`
unset (or set it to `full`).

`pnpm dev` (or `pnpm start` for a production build) runs three processes side
by side, and tees their output to `.data/logs/dev-latest.log`:

- the web app on <http://localhost:5173>;
- the background-jobs **Sidecar** (`apps/local/sidecar/`), which runs exports,
  transcriptions, renders, Publishes and posts. One Sidecar runs per database:
  it holds a lease, and a second one stops;
- the Stream Deck forwarder (ports 5172 and 5174).

The recorder service starts on demand, the first time the Video Editor needs
it, and drives Windows capture.

Settings, by what needs them (see `.env.example` for each):

| Needs               | Variables                                                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| To start at all     | `DATABASE_URL`, `STORAGE_ROOTS` (the drives the files are on, in order)                                                    |
| The `cvm` CLI       | `CVM_API_URL`, `CVM_API_TOKEN` (mint the token on the API Tokens page), `CVM_LOCAL_MACHINE`                                |
| AI features         | `ANTHROPIC_API_KEY`                                                                                                        |
| Publishing          | `DROPBOX_APP_KEY`, `DROPBOX_APP_SECRET`, `DROPBOX_REMOTE_PATH`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` |
| YouTube and streams | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `YOUTUBE_STREAM_KEY`                                                           |
| Posting Shorts      | `BUFFER_API_TOKEN`, `BUFFER_CHANNEL_ID`                                                                                    |
| Diagrams            | `TLDRAW_LICENSE_KEY`, `DIAGRAM_THUMBNAILS_DIR`, `PLANNING_SEED_GRAPH`                                                      |
| Thumbnails          | `REMOVE_BG_API_KEY`                                                                                                        |

The recorder's ffmpeg is built with `pnpm --filter @cvm/local ffmpeg:install`.

## Repository layout

A Turborepo monorepo over the pnpm workspace:

| Directory                   | What it is                                                                                                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/local`                | The application as it runs on the author's machine: the React Router app, the Video Editor, the Diagram Playground, the Publish flow, ffmpeg, the recorder service, and the `cvm` CLI |
| `apps/remote`               | The deployed RPC API the `cvm` CLI talks to (a Hono app on Vercel; see `apps/remote/README.md`)                                                                                       |
| `packages/core`             | The domain database — the Drizzle schema, the `DrizzleService` and every `db-*` operations service. Every piece of SQL in the repo lives here                                         |
| `packages/lucide-icons`     | The vendored lucide icon table, shared by `apps/local` and the overlay renderer                                                                                                       |
| `packages/overlay-renderer` | The standalone Remotion renderer for every overlay content-kind — subtitles, Chat Cards, Calls to Action and Definition Cards — with its own toolchain                                |

`packages/core` has **no filesystem access, no `child_process` and no git
coupling**, so it can be deployed as well as run locally. `pnpm lint:boundaries`
enforces that — anything that needs a machine is injected from `apps/local`
(see `packages/core/services/diagram-thumbnail-store.ts` for the shape).

### Commands

Run these from the workspace root; Turborepo fans them out and re-runs only what
changed.

| Script                 | Description                         |
| ---------------------- | ----------------------------------- |
| `pnpm dev`             | Start the local application         |
| `pnpm start`           | Build if needed, then start it      |
| `pnpm typecheck`       | Typecheck every package             |
| `pnpm test`            | Run every suite once (needs Docker) |
| `pnpm test:watch`      | Run every suite in watch mode       |
| `pnpm lint:boundaries` | Enforce the package boundaries      |
| `pnpm run check`       | Everything CI runs                  |
| `pnpm build`           | Build the local application         |

Each of these filters out `@cvm/overlay-renderer`: it ships its own
toolchain (Remotion, and a Chromium download) and has never been part of the
application's checks. Run it with `pnpm --filter @cvm/overlay-renderer`.

## Deploys

Vercel gets one project per deployable directory, each with its own Root
Directory, and relies on Vercel's **built-in unaffected-project skipping** to
decide what to deploy. There is deliberately **no Ignored Build Step**:
`turbo-ignore` is deprecated, and native skipping does not consume a concurrent
build slot. If a custom step is ever needed it is `turbo query affected`.

**Only `main` deploys.** `apps/remote/vercel.json` sets
`git.deploymentEnabled` to `{ "**": false, "main": true }`, so a push to any
other branch builds nothing: no Preview Deployment for an open PR. Production
still deploys on a merge to `main`, because a branch that matches two rules
deploys if either one is `true`. The pattern is `**` and not `*`, as `*` does
not match a slash and a `feat/thing` branch would still deploy. This is the
supported per-branch control — Vercel's dashboard has no equivalent, and the
repo takes no Ignored Build Step.

## Database migrations

Schema changes are managed with **drizzle-kit generate / migrate** (versioned SQL files), not `push`. The schema, the migrations and the drizzle config all live in `packages/core`.

### Making a schema change

1. Edit `packages/core/db/schema.ts`.
2. `pnpm db:generate` — creates a new numbered `.sql` file under `packages/core/db/migrations/`.
3. Commit it and open a PR. Matt merges it, and merging runs it: the `apps/remote` **production** build backs production up on PlanetScale, waits, then migrates (#2655). Preview builds never migrate. See `apps/remote/README.md` and [ADR 0026](docs/adr/0026-migrations-applied-by-hand.md).

Against any non-local host, `pnpm db:migrate` (and `drizzle-kit push`) refuses unless you are on a clean `main` at exactly `origin/main` — an unmerged branch once migrated production out of order. Merge first, then migrate from the main checkout. Local databases are never checked. See the ADR 0026 addendum.

Migrations are **additive-only**: no dropped or renamed columns without a two-step release. A `cvm` invocation may be in flight while a deploy lands, and it is the additive rule — not the version gate — that keeps that from breaking. The version gate refuses the box's _next_ command, naming both migration counts and telling it to pull (`packages/core/rpc/schema-version.ts`).

### First-time setup on an existing database

If the database was originally created via `drizzle-kit push` and has never run migrations:

```sh
pnpm db:baseline
```

This registers the `0000` baseline migration as already-applied so the next `pnpm db:migrate` won't replay the initial `CREATE TABLE` statements.

### Scripts

| Script                 | Description                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| `pnpm db:generate`     | Generate a new migration from schema changes                                                                 |
| `pnpm db:migrate`      | Apply pending migrations by hand (deploy no longer does this)                                                |
| `pnpm db:migrate:prod` | Back production up on PlanetScale, wait, then migrate it: the break-glass path (the deploy normally does it) |
| `pnpm db:dump`         | Nightly `pg_dump` of production to `~/backups/cvm/` (keeps 14; `--cron-line` prints the crontab entry)       |
| `pnpm db:baseline`     | Mark the `0000` baseline as applied (one-time setup)                                                         |
| `pnpm db:studio`       | Open Drizzle Studio                                                                                          |
