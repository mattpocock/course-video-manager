import { sql } from "drizzle-orm";
import { text, timestamp, varchar } from "drizzle-orm/pg-core";
import { createTable } from "./table-creator.js";
import { users } from "./schema-user.js";
import { LEGACY_AGENT_USER_ID } from "../features/users/backfilled-users.js";

/**
 * The bearer tokens the deployed API authenticates against.
 *
 * Deliberately NOT in `schema-auth.ts`: that file holds the author's
 * credentials for third-party services (YouTube, Dropbox, AI Hero), which no
 * RPC endpoint may ever read. This table is the other direction — credentials
 * OTHER machines present to us.
 *
 * `id` is the token's public prefix (`cvm_a1b2c3d4`), so a presented token is
 * resolved with one primary-key lookup and never a scan on a user-supplied
 * hash. `tokenHash` is the SHA-256 of the whole token; the secret itself exists
 * only in the mint response and on the box the author put it on.
 *
 * `ownerId` is the User the token authenticates as: today always an Agent.
 * Migration 0071 gave every existing token to `matt/legacy`, and the column
 * defaults to it, so a writer from before Users still mints a token that works.
 *
 * `expiresAt` is null for a key that never expires (personal-wiki#1135):
 * migration 0085 dropped its NOT NULL.
 */
export const apiTokens = createTable("api_token", {
  id: varchar("id", { length: 255 }).notNull().primaryKey(),
  tokenHash: text("token_hash").notNull(),
  name: text("name").notNull(),
  ownerId: varchar("owner_id", { length: 255 })
    .notNull()
    .default(LEGACY_AGENT_USER_ID)
    .references(() => users.id),
  expiresAt: timestamp("expires_at", {
    mode: "date",
    withTimezone: true,
  }),
  revokedAt: timestamp("revoked_at", { mode: "date", withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { mode: "date", withTimezone: true }),
  createdAt: timestamp("created_at", {
    mode: "date",
    withTimezone: true,
  })
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});
