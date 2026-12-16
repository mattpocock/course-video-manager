import { Command } from "@effect/cli";
import { Effect } from "effect";
import { UserOperationsService } from "@/services/db-user-operations.server";
import { detail, emitObject } from "@/cli/helpers";

export const WHOAMI_HELP = `Print the Acting User: the User this cvm runs as.

A User is anyone or anything that acts in the CVM: a Person, or an Agent that
a Person owns. The API decides who a request runs as from its token
(CVM_API_TOKEN), and every write that request makes is made as that User.
Every token minted before Users existed belongs to the Agent 'matt/legacy',
which matt owns.

OUTPUT FIELDS (one JSON object)
  id           The User's id.
  name         Its handle: a Person's own, or '<owner>/<name>' for an Agent.
  displayName  The name shown in the app.
  kind         "person" | "agent".
  owner        The owning Person's name, for an Agent; null for a Person.
  admin        true for an Admin (only a Person can be one).

EXAMPLES
  cvm whoami
  cvm whoami | jq -r .name`;

export const whoamiCommand = Command.make("whoami", {}, () =>
  Effect.gen(function* () {
    const user = yield* Effect.flatMap(UserOperationsService, (users) =>
      users.whoami()
    );
    yield* emitObject({
      id: user.id,
      name: user.name,
      displayName: user.displayName,
      kind: user.kind,
      owner: user.owner?.name ?? null,
      admin: user.isAdmin,
    });
  })
).pipe(Command.withDescription(detail(WHOAMI_HELP)));
