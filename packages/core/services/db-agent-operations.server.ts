import { and, asc, desc, eq, gt, isNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Clock, Effect } from "effect";
import { apiTokens } from "../db/schema-api-token.js";
import { users } from "../db/schema-user.js";
import { toDate } from "../features/time/clock.js";
import { API_TOKEN_DEFAULT_EXPIRY_DAYS } from "../lib/api-token-constants.js";
import { ActingUser, type User } from "./acting-user.js";
import { createApiTokenOperations } from "./db-api-token-operations.server.js";
import {
  AgentRefusedError,
  NotAllowedError,
  NotFoundError,
  UnknownDBServiceError,
} from "./db-service-errors.js";
import { DrizzleService, type Database } from "./drizzle-service.server.js";
import { withDbTransaction } from "./with-db-transaction.server.js";

const tryDb = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({
    try: fn,
    catch: (e) => new UnknownDBServiceError({ cause: e }),
  });

const DAY_MS = 24 * 60 * 60 * 1000;

const AGENT_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const KEY_NAME_MAX = 100;
const EXPIRY_DAYS_MAX = 3650;

export interface AgentSummary {
  readonly id: string;
  readonly name: string;
  readonly displayName: string;
  readonly owner: string;
  readonly createdAt: Date;
  readonly deactivatedAt: Date | null;
}

export interface AgentKeySummary {
  readonly id: string;
  readonly agent: string;
  readonly name: string;
  readonly createdAt: Date;
  readonly lastUsedAt: Date | null;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
}

export interface MadeAgentKey extends AgentKeySummary {
  readonly secret: string;
}

export interface CreateAgentParams {
  readonly name: string;
  readonly displayName?: string;
}

export interface CreateAgentKeyParams {
  readonly agent: string;
  readonly name: string;
  readonly expiresInDays?: number | "never";
}

const owners = alias(users, "owner");

const now = Effect.map(Clock.currentTimeMillis, (ms) => toDate(ms));

interface Principal {
  readonly id: string;
  readonly isAdmin: boolean;
}

const personOnly = (action: string, reason: string) =>
  Effect.flatMap(ActingUser, (user) =>
    Effect.fail(
      new NotAllowedError({ action, courseId: null, user: user.name, reason })
    )
  );

export const createAgentOperations = (db: Database) => {
  const principalOf = (user: User) =>
    Effect.gen(function* () {
      if (user.kind === "person") {
        return { id: user.id, isAdmin: user.isAdmin } satisfies Principal;
      }
      const ownerId = user.owner?.id ?? "";
      const [owner] = yield* tryDb(() =>
        db.select().from(users).where(eq(users.id, ownerId)).limit(1)
      );
      return { id: ownerId, isAdmin: owner?.isAdmin ?? false };
    });

  const findAgent = (name: string, tx?: Database) =>
    Effect.gen(function* () {
      const query = (tx ?? db)
        .select()
        .from(users)
        .where(and(eq(users.name, name), eq(users.kind, "agent")))
        .limit(1);
      const [row] = yield* tryDb(() =>
        tx === undefined ? query : query.for("update")
      );
      if (!row) {
        return yield* new NotFoundError({
          type: "agent",
          params: { name },
          message: `No Agent is named ${name}. 'cvm agent list' lists them.`,
        });
      }
      return row;
    });

  const mayManageKeys = (action: string, agent: typeof users.$inferSelect) =>
    Effect.gen(function* () {
      const principal = yield* principalOf(yield* ActingUser);
      if (principal.isAdmin || principal.id === agent.ownerId) return;
      return yield* personOnly(
        action,
        `Only ${agent.name}'s owner, or an Admin, may see or revoke its keys.`
      );
    });

  const keySummary = (
    row: typeof apiTokens.$inferSelect,
    agent: string
  ): AgentKeySummary => ({
    id: row.id,
    agent,
    name: row.name,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
  });

  const createAgent = (params: CreateAgentParams) =>
    Effect.gen(function* () {
      const user = yield* ActingUser;
      if (user.kind !== "person") {
        return yield* personOnly(
          "agent.create",
          "Only a Person makes an Agent. An Agent never can: ask the Person who owns it."
        );
      }
      if (!AGENT_NAME.test(params.name)) {
        return yield* new AgentRefusedError({
          message: `An Agent's name is 1-40 lowercase letters, digits and hyphens, such as 'robot' or 'ci-box'; got '${params.name}'.`,
        });
      }
      const name = `${user.name}/${params.name}`;
      const at = yield* now;
      const [row] = yield* tryDb(() =>
        db
          .insert(users)
          .values({
            name,
            displayName: params.displayName?.trim() || name,
            kind: "agent",
            ownerId: user.id,
            createdAt: at,
          })
          .onConflictDoNothing({ target: users.name })
          .returning()
      );
      if (!row) {
        return yield* new AgentRefusedError({
          message: `${name} already exists.`,
        });
      }
      return {
        id: row.id,
        name: row.name,
        displayName: row.displayName,
        owner: user.name,
        createdAt: row.createdAt,
        deactivatedAt: row.deactivatedAt,
      } satisfies AgentSummary;
    });

  const listAgents = () =>
    Effect.gen(function* () {
      const principal = yield* principalOf(yield* ActingUser);
      const rows = yield* tryDb(() =>
        db
          .select({ agent: users, owner: owners })
          .from(users)
          .innerJoin(owners, eq(owners.id, users.ownerId))
          .where(
            principal.isAdmin
              ? eq(users.kind, "agent")
              : eq(users.ownerId, principal.id)
          )
          .orderBy(asc(users.name))
      );
      return rows.map(({ agent, owner }): AgentSummary => ({
        id: agent.id,
        name: agent.name,
        displayName: agent.displayName,
        owner: owner.name,
        createdAt: agent.createdAt,
        deactivatedAt: agent.deactivatedAt,
      }));
    });

  const createKey = (params: CreateAgentKeyParams) =>
    withDbTransaction(db, (tx) =>
      Effect.gen(function* () {
        const user = yield* ActingUser;
        if (user.kind !== "person") {
          return yield* personOnly(
            "agent-key.create",
            "Only a Person makes an Agent Key. An Agent never can: ask the Person who owns it."
          );
        }
        const agent = yield* findAgent(params.agent, tx);
        if (agent.ownerId !== user.id) {
          return yield* personOnly(
            "agent-key.create",
            `Only ${agent.name}'s owner makes its keys. An Admin may list and revoke them, never make one.`
          );
        }
        if (agent.deactivatedAt !== null) {
          return yield* new AgentRefusedError({
            message: `${agent.name} is deactivated.`,
          });
        }
        const name = params.name.trim();
        if (name.length === 0 || name.length > KEY_NAME_MAX) {
          return yield* new AgentRefusedError({
            message: `A key's name is 1-${KEY_NAME_MAX} characters, such as the box it goes on.`,
          });
        }
        const days = params.expiresInDays ?? API_TOKEN_DEFAULT_EXPIRY_DAYS;
        if (
          days !== "never" &&
          (!Number.isInteger(days) || days < 1 || days > EXPIRY_DAYS_MAX)
        ) {
          return yield* new AgentRefusedError({
            message: `A key expires in 1 to ${EXPIRY_DAYS_MAX} days, or never; got ${days}.`,
          });
        }

        const at = yield* now;
        const [live] = yield* tryDb(() =>
          tx
            .select({ id: apiTokens.id })
            .from(apiTokens)
            .where(
              and(
                eq(apiTokens.ownerId, agent.id),
                eq(apiTokens.name, name),
                isNull(apiTokens.revokedAt),
                or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, at))
              )
            )
            .limit(1)
        );
        if (live) {
          return yield* new AgentRefusedError({
            message: `${agent.name} already has a live key named '${name}' (${live.id}). Revoke it first, or pick another name.`,
          });
        }

        const minted = yield* createApiTokenOperations(tx).mint({
          ownerId: agent.id,
          name,
          createdAt: at,
          expiresAt:
            days === "never" ? null : toDate(at.getTime() + days * DAY_MS),
        });
        return {
          id: minted.id,
          agent: agent.name,
          name: minted.name,
          createdAt: minted.createdAt,
          lastUsedAt: minted.lastUsedAt,
          expiresAt: minted.expiresAt,
          revokedAt: minted.revokedAt,
          secret: minted.secret,
        } satisfies MadeAgentKey;
      })
    );

  const listKeys = (agentName: string) =>
    Effect.gen(function* () {
      const agent = yield* findAgent(agentName);
      yield* mayManageKeys("agent-key.list", agent);
      const rows = yield* tryDb(() =>
        db
          .select()
          .from(apiTokens)
          .where(eq(apiTokens.ownerId, agent.id))
          .orderBy(desc(apiTokens.createdAt))
      );
      return rows.map((row) => keySummary(row, agent.name));
    });

  const revokeKey = (id: string) =>
    Effect.gen(function* () {
      const [row] = yield* tryDb(() =>
        db
          .select({ key: apiTokens, agent: users })
          .from(apiTokens)
          .innerJoin(users, eq(users.id, apiTokens.ownerId))
          .where(eq(apiTokens.id, id))
          .limit(1)
      );
      if (!row) {
        return yield* new NotFoundError({ type: "agentKey", params: { id } });
      }
      yield* mayManageKeys("agent-key.revoke", row.agent);
      const revoked = yield* createApiTokenOperations(db).revoke(id);
      return {
        ...keySummary(row.key, row.agent.name),
        revokedAt: revoked.revokedAt,
      } satisfies AgentKeySummary;
    });

  return { createAgent, listAgents, createKey, listKeys, revokeKey };
};

export class AgentOperationsService extends Effect.Service<AgentOperationsService>()(
  "AgentOperationsService",
  {
    effect: Effect.gen(function* () {
      const db = yield* DrizzleService;
      return createAgentOperations(db);
    }),
  }
) {}
