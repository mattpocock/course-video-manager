import { Args, Command, Options } from "@effect/cli";
import { Effect } from "effect";
import {
  UserOperationsService,
  type IssuedLoginLink,
} from "@/services/db-user-operations.server";
import { detail, emitNdjson, emitObject, note } from "@/cli/helpers";
import { resolveAppUrl } from "@/cli/env";

export const loginLinkUrl = (secret: string): string =>
  `${resolveAppUrl()}/login-links/${secret}`;

export const emitLoginLink = (issued: IssuedLoginLink) =>
  Effect.gen(function* () {
    const link = loginLinkUrl(issued.loginLink.secret);
    yield* note(
      `Hand this Login Link to ${issued.user.name} yourself: it is shown once, works once, and lasts 15 minutes.\n  On their machine: cvm login --link '${link}'`
    );
    yield* emitObject({
      name: issued.user.name,
      displayName: issued.user.displayName,
      kind: issued.user.kind,
      admin: issued.user.admin,
      active: issued.user.active,
      loginLink: link,
      expiresAt: issued.loginLink.expiresAt,
    });
  });

const nameArg = Args.text({ name: "name" });

const displayName = Options.text("display-name").pipe(
  Options.withDescription("the name shown in the app, such as 'Ada Lovelace'")
);

const createCommand = Command.make(
  "create",
  { displayName, name: nameArg },
  ({ displayName, name }) =>
    Effect.gen(function* () {
      const users = yield* UserOperationsService;
      yield* emitLoginLink(yield* users.createPerson({ name, displayName }));
    })
).pipe(
  Command.withDescription(
    detail(`Add a Person, and print the Login Link they get in with.

Admin only, as a Person: an Agent is refused (exit 10, NotAllowedError), even
one an Admin owns. The name is the Person's handle: lowercase letters, digits
and inner hyphens. A taken name, or one with a '/' (an Agent's), exits 3.

There is no email. Hand the Login Link over yourself: it works once and lasts
15 minutes. The Person runs 'cvm login --link <link>'. If it runs out first,
'cvm user login-link <name>' makes another.

OUTPUT (one JSON object)
  name, displayName, kind, admin, active   The new Person.
  loginLink    The Login Link, shown once.
  expiresAt    When it stops working.

EXAMPLES
  cvm user create --display-name 'Ada Lovelace' ada`)
  )
);

const loginLinkCommand = Command.make(
  "login-link",
  { name: nameArg },
  ({ name }) =>
    Effect.gen(function* () {
      const users = yield* UserOperationsService;
      yield* emitLoginLink(yield* users.createLoginLink(name));
    })
).pipe(
  Command.withDescription(
    detail(`Make a fresh Login Link for a Person, such as one whose first
link ran out. Admin only, as a Person (exit 10 otherwise). An Agent's name, or
a deactivated User's, exits 3: an Agent authenticates with an Agent Key.

Output as 'cvm user create'.`)
  )
);

const listCommand = Command.make("list", {}, () =>
  Effect.gen(function* () {
    const users = yield* UserOperationsService;
    yield* emitNdjson(yield* users.listUsers());
  })
).pipe(
  Command.withDescription(
    detail(`Every User, by name (NDJSON), deactivated ones included. Admin
only; an Agent an Admin owns may list too.

OUTPUT FIELDS
  id, name, displayName
  kind           "person" | "agent".
  owner          The owning Person's name, for an Agent; null for a Person.
  admin          true for an Admin.
  active         false once deactivated.
  createdAt, deactivatedAt`)
  )
);

const deactivateCommand = Command.make(
  "deactivate",
  { name: nameArg },
  ({ name }) =>
    Effect.gen(function* () {
      const users = yield* UserOperationsService;
      yield* emitObject(yield* users.deactivateUser(name));
    })
).pipe(
  Command.withDescription(
    detail(`Deactivate a User. Every Login and Agent Key they hold, and those
of the Agents they own, end at once, as does any Login Link still waiting.
What they did stays attributed to them. Admin only, as a Person; an Admin
cannot deactivate themselves (exit 3).`)
  )
);

const reactivateCommand = Command.make(
  "reactivate",
  { name: nameArg },
  ({ name }) =>
    Effect.gen(function* () {
      const users = yield* UserOperationsService;
      yield* emitObject(yield* users.reactivateUser(name));
    })
).pipe(
  Command.withDescription(
    detail(`Reactivate a deactivated User. No credential comes back: a Person
signs in again with 'cvm login' or a fresh Login Link ('cvm user login-link'),
and an Agent needs a new Agent Key. Admin only, as a Person.`)
  )
);

const remove = Options.boolean("remove").pipe(
  Options.withDescription("take the Admin flag away instead of giving it")
);

const adminCommand = Command.make(
  "admin",
  { remove, name: nameArg },
  ({ remove, name }) =>
    Effect.gen(function* () {
      const users = yield* UserOperationsService;
      yield* emitObject(yield* users.setAdmin(name, !remove));
    })
).pipe(
  Command.withDescription(
    detail(`Make a Person an Admin, or with --remove take it away. Only a
Person can be an Admin (an Agent's name exits 3), and an Admin cannot remove
their own flag. Admin only, as a Person.

EXAMPLES
  cvm user admin ada
  cvm user admin --remove ada`)
  )
);

export const USER_HELP = `Users: the People and Agents who act in the CVM.

A User is a Person or an Agent a Person owns ('<owner>/<name>'). An Admin
adds People here; there is no email, so adding one prints a Login Link the
Admin hands over by hand. Users are deactivated, never deleted.

Every verb but 'list' is a Person-only Admin act: an Agent is refused (exit
10) even when an Admin owns it.

VERBS
  cvm user create --display-name <d> <name>   add a Person; prints a Login Link
  cvm user login-link <name>                  a fresh Login Link for a Person
  cvm user list                               every User
  cvm user deactivate <name>                  end all their access
  cvm user reactivate <name>                  let them sign in again
  cvm user admin [--remove] <name>            give or take the Admin flag`;

export const userCommand = Command.make("user").pipe(
  Command.withDescription(detail(USER_HELP)),
  Command.withSubcommands([
    createCommand,
    loginLinkCommand,
    listCommand,
    deactivateCommand,
    reactivateCommand,
    adminCommand,
  ])
);
