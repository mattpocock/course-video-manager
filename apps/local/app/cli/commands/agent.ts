import { Args, Command, Options } from "@effect/cli";
import { Effect, Option } from "effect";
import { AgentOperationsService } from "@/services/db-agent-operations.server";
import { detail, emitNdjson, emitObject, parseError } from "@/cli/helpers";

export const AGENT_HELP = `Your Agents: Users you own, named '<you>/<name>'.

An Agent acts as itself, not as you, so the Edit Log tells your edits from
your agents'. It acts with your rights, except the Person-only acts: an Agent
never makes an Agent or an Agent Key, and is refused with exit 10.

An Agent authenticates with Agent Keys ('cvm agent-key --help'). Every API
Token made before Agent Keys is a key of 'matt/legacy'.

VERBS
  cvm agent create [--display-name <text>] <name>   make '<you>/<name>'
  cvm agent list                                     your Agents (an Admin: all)

OUTPUT FIELDS (one JSON object per Agent)
  id, name ('<owner>/<name>'), displayName, owner, createdAt, deactivatedAt`;

const createCommand = Command.make(
  "create",
  {
    name: Args.text({ name: "name" }),
    displayName: Options.text("display-name").pipe(
      Options.withDescription("The name shown in the app."),
      Options.optional
    ),
  },
  ({ name, displayName }) =>
    Effect.gen(function* () {
      const agents = yield* AgentOperationsService;
      const agent = yield* agents.createAgent({
        name,
        displayName: Option.getOrUndefined(displayName),
      });
      yield* emitObject({ ...agent, kind: "agent" });
    })
).pipe(
  Command.withDescription(
    detail(`Make an Agent you own, named '<you>/<name>'.

<name> is 1-40 lowercase letters, digits and hyphens. A name already taken,
or a bad one, exits 3. Only a Person makes an Agent: an Agent exits 10.

EXAMPLES
  cvm agent create robot
  cvm agent create ci-box --display-name "CI box"`)
  )
);

const listCommand = Command.make("list", {}, () =>
  Effect.gen(function* () {
    const agents = yield* AgentOperationsService;
    yield* emitNdjson(yield* agents.listAgents());
  })
).pipe(
  Command.withDescription(
    detail(`Your Agents, by name (NDJSON). An Admin sees every Agent.`)
  )
);

export const agentCommand = Command.make("agent").pipe(
  Command.withDescription(detail(AGENT_HELP)),
  Command.withSubcommands([createCommand, listCommand])
);

export const AGENT_KEY_HELP = `An Agent's keys: the credentials it authenticates with.

Put a key on the box as CVM_API_TOKEN, and every cvm there acts as the Agent
('cvm whoami'). Make one key per box or job, so losing one box costs only
that box: revoking a key leaves the Agent's other keys working.

Only the Agent's owner makes its keys, and the secret is shown once, when it
is made. The owner or an Admin lists and revokes them; a list never shows a
secret. An Agent never makes a key (exit 10), nor does anyone but the owner,
an Admin included (exit 10).

VERBS
  cvm agent-key create [--expires 30d|never] <agent> <key-name>
  cvm agent-key list <agent>
  cvm agent-key revoke <id>

OUTPUT FIELDS (one JSON object per key)
  id          The key's public id, for 'revoke'.
  agent       The Agent's name, '<owner>/<name>'.
  name        Unique among the Agent's live (unrevoked, unexpired) keys.
  createdAt, lastUsedAt, revokedAt
  expiresAt   When it stops working, or 'never'.
  secret      'create' only: the key itself. Shown once; copy it now.`;

const EXPIRES = /^(\d+)d$/;

const parseExpires = (raw: string) => {
  if (raw === "never") return Effect.succeed<number | "never">("never");
  const days = EXPIRES.exec(raw)?.[1];
  return days === undefined
    ? Effect.fail(
        parseError(
          `--expires is a number of days, such as 30d, or never; got '${raw}'`,
          "agent-key"
        )
      )
    : Effect.succeed<number | "never">(Number(days));
};

const shown = <K extends { readonly expiresAt: Date | null }>(key: K) => ({
  ...key,
  expiresAt: key.expiresAt ?? "never",
});

const createKeyCommand = Command.make(
  "create",
  {
    agent: Args.text({ name: "agent" }),
    name: Args.text({ name: "key-name" }),
    expires: Options.text("expires").pipe(
      Options.withDescription(
        "How long it lasts, in days, e.g. 30d, or never (90d)."
      ),
      Options.optional
    ),
  },
  ({ agent, name, expires }) =>
    Effect.gen(function* () {
      const expiresInDays = yield* Option.match(expires, {
        onNone: () => Effect.succeed(undefined),
        onSome: parseExpires,
      });
      const agents = yield* AgentOperationsService;
      yield* emitObject(
        shown(yield* agents.createKey({ agent, name, expiresInDays }))
      );
    })
).pipe(
  Command.withDescription(
    detail(`Make a key for one of your Agents. Prints its secret, once.

It expires after --expires days (default 90d), or never with --expires never.
A name another of the Agent's live keys has exits 3.

EXAMPLES
  cvm agent-key create matt/robot laptop
  cvm agent-key create --expires 30d matt/robot ci | jq -r .secret
  cvm agent-key create --expires never matt/robot nightly`)
  )
);

const listKeysCommand = Command.make(
  "list",
  { agent: Args.text({ name: "agent" }) },
  ({ agent }) =>
    Effect.gen(function* () {
      const agents = yield* AgentOperationsService;
      yield* emitNdjson((yield* agents.listKeys(agent)).map(shown));
    })
).pipe(
  Command.withDescription(
    detail(`An Agent's keys, newest first (NDJSON), revoked and expired ones
included. Never a secret. Its owner or an Admin only.

EXAMPLES
  cvm agent-key list matt/legacy`)
  )
);

const revokeKeyCommand = Command.make(
  "revoke",
  { id: Args.text({ name: "id" }) },
  ({ id }) =>
    Effect.gen(function* () {
      const agents = yield* AgentOperationsService;
      yield* emitObject(shown(yield* agents.revokeKey(id)));
    })
).pipe(
  Command.withDescription(
    detail(`End one key now. The Agent's other keys keep working. Its owner or
an Admin only. Revoking a revoked key changes nothing; an unknown id exits 2.

EXAMPLES
  cvm agent-key revoke cvm_a1b2c3d4`)
  )
);

export const agentKeyCommand = Command.make("agent-key").pipe(
  Command.withDescription(detail(AGENT_KEY_HELP)),
  Command.withSubcommands([createKeyCommand, listKeysCommand, revokeKeyCommand])
);
