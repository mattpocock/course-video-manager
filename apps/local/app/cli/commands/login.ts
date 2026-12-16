import { Args, Command, Options } from "@effect/cli";
import { Clock, Effect, Option } from "effect";
import { hostname } from "node:os";
import {
  LoginOperationsService,
  type LoginCollection,
} from "@/services/db-login-operations.server";
import { NotFoundError } from "@/services/db-service-errors";
import { ConfigurationError } from "@cvm/core/rpc/rpc-errors";
import { loginLinkSecretFrom } from "@cvm/core/lib/login-secret.server";
import { detail, emitNdjson, emitObject, note } from "@/cli/helpers";
import { API_TOKEN_ENV_KEY, resolveAppUrl } from "@/cli/env";
import { LoginClient } from "@/cli/rpc-layer.login";
import { forgetLogin, readSavedLogin, saveLogin } from "@/cli/saved-logins";
import { readEnv } from "@/packages/env";
import { toDate } from "@/packages/clock";

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const LOGIN_POLL_MS = 2000;

export const LOGIN_HELP = `Log this machine in as you, a Person, by approval.

'cvm login' starts a Login Request and prints a short user code and a link to
the approval page in the desktop app. Open it, check the code and the host
match this terminal, and approve. Or, on a machine that is already logged in,
run 'cvm login approve <code>'. cvm waits, then saves the new Login.

With no Login anywhere yet, use the Login Link an Admin handed you:
'cvm login --link <link>'. It works once, within 15 minutes of being made,
and logs this machine in as the Person it was made for. A link that is used,
expired or wrong exits 2: ask an Admin for a fresh one.

A Login Request lasts 10 minutes. The Login it makes is this machine's own,
so logging out here leaves your other machines logged in. It renews every
time it is used and ends after 90 days unused; cvm then exits 5 with "This
login ended after 90 days unused. Run \`cvm login\`."

The Login is saved, mode 0600, in your config directory
(~/.config/cvm/logins.json), keyed by
the API URL, never in the repo. ${API_TOKEN_ENV_KEY}, when set, wins over it,
so an Agent's box never acts as a Person by accident.

Only a Person approves a Login Request: an Agent is refused, exit 10.

OUTPUT (one JSON object, once approved)
  login        The new Login's id ('cvm login list', 'cvm login revoke').
  user         The Person it is logged in as.
  savedTo      The file it is saved in.

VERBS
  cvm login                   log this machine in
  cvm login --link <link>     log this machine in with a Login Link
  cvm login approve <code>    approve another machine's Login Request
  cvm login list              your live Logins
  cvm login revoke <id>       end one of your Logins
  cvm logout                  end this machine's Login`;

const saveCollected = (
  apiUrl: string,
  collected: Extract<LoginCollection, { status: "collected" }>
) =>
  Effect.gen(function* () {
    const savedTo = yield* Effect.try({
      try: () =>
        saveLogin(apiUrl, {
          loginId: collected.login.id,
          secret: collected.login.secret,
        }),
      catch: (error) => new ConfigurationError({ message: messageOf(error) }),
    });
    if (readEnv(API_TOKEN_ENV_KEY) !== undefined) {
      yield* note(
        `${API_TOKEN_ENV_KEY} is set, and wins over this Login: unset it to act as ${collected.user.name}.`
      );
    }
    yield* emitObject({
      login: collected.login.id,
      user: collected.user.name,
      savedTo,
    });
  });

const runLinkLogin = (link: string) =>
  Effect.gen(function* () {
    const client = yield* LoginClient;
    const redeemed = yield* client.redeemLink(loginLinkSecretFrom(link), {
      host: hostname(),
    });
    yield* saveCollected(client.apiUrl, redeemed);
  });

const runLogin = Effect.gen(function* () {
  const client = yield* LoginClient;
  const host = hostname();
  const started = yield* client.start({ host });
  const link = `${resolveAppUrl()}/login-requests/${started.userCode}`;

  yield* note(`Your one-time code: ${started.userCode}`);
  yield* note(
    `Approve it at ${link}\n  or run 'cvm login approve ${started.userCode}' on a logged-in machine.`
  );
  yield* note(`Waiting for approval (the code lasts 10 minutes)...`);

  const expiresAt = toDate(started.expiresAt.valueOf()).getTime();
  for (;;) {
    const collected = yield* client.collect(started.requestId);
    if (collected.status === "collected") {
      return yield* saveCollected(client.apiUrl, collected);
    }
    if ((yield* Clock.currentTimeMillis) >= expiresAt) {
      return yield* new NotFoundError({
        type: "loginRequest",
        params: {},
        message:
          "The Login Request expired before it was approved. Run `cvm login` again.",
      });
    }
    yield* Effect.sleep(LOGIN_POLL_MS);
  }
});

const approveCommand = Command.make(
  "approve",
  { code: Args.text({ name: "code" }) },
  ({ code }) =>
    Effect.gen(function* () {
      const logins = yield* LoginOperationsService;
      const approved = yield* logins.approveRequest(code);
      yield* emitObject({
        userCode: approved.userCode,
        host: approved.host,
        approved: approved.approved,
      });
    })
).pipe(
  Command.withDescription(
    detail(`Approve another machine's Login Request, as you.

Type the code its 'cvm login' printed, after checking the host is yours. The
new Login is logged in as the Person this cvm runs as ('cvm whoami'). An Agent
is refused (exit 10, NotAllowedError). A code that is wrong, expired or
already approved exits 2.

EXAMPLES
  cvm login approve WDJB-MJHT`)
  )
);

const listCommand = Command.make("list", {}, () =>
  Effect.gen(function* () {
    const logins = yield* LoginOperationsService;
    yield* emitNdjson(yield* logins.listLogins());
  })
).pipe(
  Command.withDescription(
    detail(`Your live Logins, newest first (NDJSON).

OUTPUT FIELDS
  id          The Login's id, for 'cvm login revoke'.
  kind        "cli" | "desktop".
  where       The machine's host name, or the browser and OS.
  createdAt, lastUsedAt, expiresAt   It expires 90 days after its last use.
  current     true for the Login this cvm is using.`)
  )
);

const revokeCommand = Command.make(
  "revoke",
  { id: Args.text({ name: "id" }) },
  ({ id }) =>
    Effect.gen(function* () {
      const logins = yield* LoginOperationsService;
      yield* emitObject(yield* logins.revokeLogin(id));
    })
).pipe(
  Command.withDescription(
    detail(`End one of your Logins, such as one on a machine you no longer
have. Your other Logins keep working. A Login that is not yours, or not live,
exits 2.

EXAMPLES
  cvm login list
  cvm login revoke 3f9a0c1d2b4e5f60`)
  )
);

const link = Options.text("link").pipe(
  Options.withDescription(
    "redeem a Login Link an Admin handed you, instead of waiting for approval"
  ),
  Options.optional
);

export const loginCommand = Command.make("login", { link }, ({ link }) =>
  Option.match(link, { onNone: () => runLogin, onSome: runLinkLogin })
).pipe(
  Command.withDescription(detail(LOGIN_HELP)),
  Command.withSubcommands([approveCommand, listCommand, revokeCommand])
);

export const logoutCommand = Command.make("logout", {}, () =>
  Effect.gen(function* () {
    const client = yield* LoginClient;
    const saved = yield* Effect.try({
      try: () => readSavedLogin(client.apiUrl),
      catch: (error) => new ConfigurationError({ message: messageOf(error) }),
    });
    if (saved === undefined) {
      return yield* new NotFoundError({
        type: "login",
        params: {},
        message: `No Login is saved on this machine for ${client.apiUrl}.`,
      });
    }
    yield* client.logout(saved.secret).pipe(
      Effect.catchTags({
        AuthenticationError: () => Effect.void,
        NotFoundError: () => Effect.void,
      })
    );
    yield* Effect.try({
      try: () => forgetLogin(client.apiUrl),
      catch: (error) => new ConfigurationError({ message: messageOf(error) }),
    });
    yield* emitObject({ loggedOut: saved.loginId });
  })
).pipe(
  Command.withDescription(
    detail(`End this machine's Login, and forget it here.

Only this machine's Login ends: your other machines stay logged in. It uses
the saved Login even when ${API_TOKEN_ENV_KEY} is set. With no saved Login it
exits 2.`)
  )
);
