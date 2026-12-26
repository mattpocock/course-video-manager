import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AgentOperationsService,
  type AgentKeySummary,
  type AgentSummary,
} from "@/services/db-agent-operations.server";
import { ActingUser } from "@cvm/core/services/acting-user";
import { API_TOKEN_DEFAULT_EXPIRY_DAYS } from "@cvm/core/lib/api-token-constants";
import {
  expiryFromForm,
  expiryLabel,
  isExpired,
} from "@/features/agents/agent-key-expiry";
import { makeAction, makeLoader } from "@/services/route-action.server";
import { Effect, Schema } from "effect";
import { Ban, Bot, Copy, KeyRound } from "lucide-react";
import { useEffect, useState } from "react";
import { useFetcher } from "react-router";
import type { Route } from "./+types/_app.agents";
import { nowMs, toDate } from "@/packages/clock";

export const meta: Route.MetaFunction = () => [{ title: "CVM - Agents" }];

export const loader = makeLoader({
  effect: () =>
    Effect.gen(function* () {
      const me = yield* ActingUser;
      const agents = yield* AgentOperationsService;
      const list = yield* agents.listAgents();
      return {
        me: me.name,
        agents: yield* Effect.forEach(list, (agent) =>
          Effect.map(agents.listKeys(agent.name), (keys) => ({
            ...agent,
            keys,
          }))
        ),
      };
    }),
});

type ActionResult = {
  readonly secret: string | null;
  readonly error: string | null;
};

const agentFormSchema = Schema.Union(
  Schema.Struct({ intent: Schema.Literal("revoke-key"), id: Schema.String }),
  Schema.Struct({
    intent: Schema.Literal("create-agent"),
    name: Schema.String,
  }),
  Schema.Struct({
    intent: Schema.Literal("create-key"),
    agent: Schema.String,
    name: Schema.String,
    expiresInDays: Schema.optional(Schema.String),
    expiresNever: Schema.optional(Schema.String),
  })
);

export const action = makeAction({
  input: "formData",
  effect: ({ payload }) =>
    Effect.gen(function* () {
      const agents = yield* AgentOperationsService;
      const form = yield* Schema.decodeUnknown(agentFormSchema)(payload);

      if (form.intent === "revoke-key") {
        yield* agents.revokeKey(form.id);
        return { secret: null, error: null } satisfies ActionResult;
      }
      if (form.intent === "create-agent") {
        yield* agents.createAgent({ name: form.name.trim() });
        return { secret: null, error: null } satisfies ActionResult;
      }

      const made = yield* agents.createKey({
        agent: form.agent,
        name: form.name,
        expiresInDays: expiryFromForm(form),
      });
      return { secret: made.secret, error: null } satisfies ActionResult;
    }).pipe(
      Effect.catchTags({
        AgentRefusedError: (error) =>
          Effect.succeed({ secret: null, error: error.message }),
        NotAllowedError: (error) =>
          Effect.succeed({ secret: null, error: error.message }),
      })
    ),
  errors: { NotFoundError: 404 },
});

const asDate = (value: Date | string): Date =>
  typeof value === "string" ? toDate(value) : value;

const formatDate = (value: Date | string | null): string =>
  value === null ? "—" : asDate(value).toLocaleDateString();

const statusOf = (key: AgentKeySummary): string => {
  if (key.revokedAt !== null) return "revoked";
  if (isExpired(key.expiresAt, nowMs())) return "expired";
  return "active";
};

type KeyRowProps = {
  readonly agentKey: AgentKeySummary;
  readonly onRevoke: (id: string) => void;
};

function KeyRow({ agentKey, onRevoke }: KeyRowProps) {
  const status = statusOf(agentKey);

  return (
    <div className="flex items-center justify-between gap-4 p-3 border rounded-lg">
      <div className="min-w-0">
        <div className="font-medium truncate">{agentKey.name}</div>
        <div className="text-xs text-muted-foreground font-mono">
          {agentKey.id}
        </div>
      </div>
      <div className="text-xs text-muted-foreground text-right shrink-0 space-y-0.5">
        <div>made {formatDate(agentKey.createdAt)}</div>
        <div>last used {formatDate(agentKey.lastUsedAt)}</div>
        <div>expires {expiryLabel(agentKey.expiresAt)}</div>
      </div>
      <div className="shrink-0 w-24 text-right">
        {status === "active" ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onRevoke(agentKey.id)}
          >
            <Ban className="w-3.5 h-3.5" />
            Revoke
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">{status}</span>
        )}
      </div>
    </div>
  );
}

type AgentCardProps = {
  readonly agent: AgentSummary & { readonly keys: AgentKeySummary[] };
  readonly mine: boolean;
  readonly busy: boolean;
  readonly onRevoke: (id: string) => void;
  readonly onCreateKey: (form: HTMLFormElement) => void;
};

function AgentCard({
  agent,
  mine,
  busy,
  onRevoke,
  onCreateKey,
}: AgentCardProps) {
  const [never, setNever] = useState(false);

  return (
    <section className="p-4 border rounded-lg space-y-3">
      <div className="flex items-center gap-2">
        <Bot className="w-4 h-4 text-muted-foreground" />
        <h2 className="font-semibold font-mono">{agent.name}</h2>
        {agent.deactivatedAt !== null && (
          <span className="text-xs text-muted-foreground">deactivated</span>
        )}
      </div>

      {mine && agent.deactivatedAt === null && (
        <form
          className="flex items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            onCreateKey(event.currentTarget);
          }}
        >
          <input type="hidden" name="intent" value="create-key" />
          <input type="hidden" name="agent" value={agent.name} />
          <div className="flex-1">
            <Label htmlFor={`key-name-${agent.id}`}>Key name</Label>
            <Input
              id={`key-name-${agent.id}`}
              name="name"
              placeholder="the box it goes on"
              autoComplete="off"
            />
          </div>
          <div className="w-32">
            <Label htmlFor={`key-expiry-${agent.id}`}>Expires in (days)</Label>
            <Input
              id={`key-expiry-${agent.id}`}
              name="expiresInDays"
              type="number"
              min={1}
              defaultValue={API_TOKEN_DEFAULT_EXPIRY_DAYS}
              disabled={never}
            />
          </div>
          <label className="flex items-center gap-1.5 h-9 text-sm">
            <input
              type="checkbox"
              name="expiresNever"
              checked={never}
              onChange={(event) => setNever(event.currentTarget.checked)}
            />
            Never expires
          </label>
          <Button type="submit" disabled={busy}>
            <KeyRound className="w-4 h-4" />
            Make key
          </Button>
        </form>
      )}

      {agent.keys.length === 0 ? (
        <p className="text-sm text-muted-foreground">No keys yet.</p>
      ) : (
        <div className="space-y-2">
          {agent.keys.map((key) => (
            <KeyRow key={key.id} agentKey={key} onRevoke={onRevoke} />
          ))}
        </div>
      )}
    </section>
  );
}

export default function Agents({ loaderData }: Route.ComponentProps) {
  const fetcher = useFetcher<ActionResult>();
  const [secret, setSecret] = useState<string | null>(null);

  useEffect(() => {
    if (fetcher.state !== "idle" || fetcher.data === undefined) return;
    setSecret(fetcher.data.secret);
  }, [fetcher.state, fetcher.data]);

  const busy = fetcher.state !== "idle";
  const error = fetcher.state === "idle" ? (fetcher.data?.error ?? null) : null;
  const revoke = (id: string) => {
    void fetcher.submit({ intent: "revoke-key", id }, { method: "post" });
  };
  const createKey = (form: HTMLFormElement) => {
    void fetcher.submit(form, { method: "post" });
  };

  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground">
      <div className="p-8 max-w-3xl">
        <h1 className="text-3xl font-bold mb-2">Agents</h1>
        <p className="text-muted-foreground mb-6">
          An Agent is a User you own, named{" "}
          <code className="font-mono">{loaderData.me}/&lt;name&gt;</code>, that
          acts as itself, so the Edit Log tells its edits from yours. Give it
          one key per box, put there as{" "}
          <code className="font-mono">CVM_API_TOKEN</code>. Revoking a key
          leaves the Agent's other keys working. Every API Token made before
          Agents is a key of <code className="font-mono">matt/legacy</code>.
        </p>

        <fetcher.Form method="post" className="flex items-end gap-3 mb-8">
          <input type="hidden" name="intent" value="create-agent" />
          <div className="flex-1">
            <Label htmlFor="agent-name">New Agent</Label>
            <Input
              id="agent-name"
              name="name"
              placeholder="robot"
              autoComplete="off"
            />
          </div>
          <Button type="submit" disabled={busy}>
            <Bot className="w-4 h-4" />
            Make Agent
          </Button>
        </fetcher.Form>

        {error !== null && (
          <p role="alert" className="mb-6 text-sm text-destructive">
            {error}
          </p>
        )}

        {secret !== null && (
          <div className="mb-8 p-4 border rounded-lg bg-muted/40">
            <div className="font-medium mb-1">
              Copy this now — it is shown once
            </div>
            <p className="text-xs text-muted-foreground mb-3">
              Only the hash is stored. Leave this page without copying and the
              key is unusable: revoke it and make another.
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 font-mono text-xs break-all p-2 rounded bg-background border">
                {secret}
              </code>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  void navigator.clipboard.writeText(secret);
                }}
              >
                <Copy className="w-3.5 h-3.5" />
                Copy
              </Button>
            </div>
          </div>
        )}

        <div className="space-y-4">
          {loaderData.agents.map((agent) => (
            <AgentCard
              key={agent.id}
              agent={agent}
              mine={agent.owner === loaderData.me}
              busy={busy}
              onRevoke={revoke}
              onCreateKey={createKey}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
