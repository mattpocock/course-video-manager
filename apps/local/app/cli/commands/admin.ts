import { Args, Command } from "@effect/cli";
import { ConfigProvider, Effect, Layer } from "effect";
import { ActingUser } from "@cvm/core/services/acting-user";
import { GitWorktreeProbeLive } from "@cvm/core/git-worktree";
import { UserOperationsService } from "@/services/db-user-operations.server";
import { DrizzleService } from "@/services/drizzle-service.server";
import { loadRepoEnv } from "@/packages/env";
import { detail } from "@/cli/helpers";
import { requireLocalMachine } from "@/cli/local-only";
import { emitLoginLink } from "./user";

export const NEEDS_THE_DATABASE =
  "it reads and writes the database directly, with this machine's DATABASE_URL, to let the first Person in before anyone can approve a Login";

export const printLoginLink = (name: string) =>
  Effect.gen(function* () {
    const users = yield* UserOperationsService;
    yield* emitLoginLink(yield* users.createLoginLink(name));
  }).pipe(Effect.provide(ActingUser.matt));

const consoleLayer = UserOperationsService.Default.pipe(
  Layer.provide(
    DrizzleService.Default.pipe(Layer.provide(GitWorktreeProbeLive))
  )
);

const loginLinkCommand = Command.make(
  "login-link",
  { name: Args.text({ name: "name" }) },
  ({ name }) =>
    requireLocalMachine("cvm admin login-link", NEEDS_THE_DATABASE).pipe(
      Effect.zipRight(Effect.sync(() => loadRepoEnv())),
      Effect.zipRight(
        printLoginLink(name).pipe(
          Effect.provide(consoleLayer),
          Effect.withConfigProvider(ConfigProvider.fromEnv())
        )
      )
    )
).pipe(
  Command.withDescription(
    detail(`Print a fresh Login Link for a Person, straight from the
database. The bootstrap: how the first Person signs in when no other machine
is logged in to approve 'cvm login'. It needs no credential.

Local-only: it refuses on any machine but the author's (exit 7) before doing
any work. The link is made as matt, works once and lasts 15 minutes. An
Agent's name, or a deactivated User's, exits 3.

Anywhere else, an Admin runs 'cvm user login-link <name>' instead.

EXAMPLES
  cvm admin login-link matt
  cvm login --link "$(cvm admin login-link matt | jq -r .loginLink)"`)
  )
);

export const adminCommand = Command.make("admin").pipe(
  Command.withDescription(
    detail(`The author's console commands, run on the author's machine
against the database. Local-only (exit 7 anywhere else).

VERBS
  cvm admin login-link <name>   a Login Link for a Person, for bootstrapping`)
  ),
  Command.withSubcommands([loginLinkCommand])
);
