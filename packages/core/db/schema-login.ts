import { sql } from "drizzle-orm";
import { check, index, text, timestamp, varchar } from "drizzle-orm/pg-core";
import { createTable } from "./table-creator.js";
import { users } from "./schema-user.js";

export type LoginKind = "desktop" | "cli";

export type LoginEndReason = "logout" | "revoked" | "expired";

export const logins = createTable(
  "login",
  {
    id: varchar("id", { length: 255 }).notNull().primaryKey(),
    secretHash: text("secret_hash").notNull(),
    userId: varchar("user_id", { length: 255 })
      .notNull()
      .references(() => users.id),
    kind: text("kind").$type<LoginKind>().notNull(),
    where: text("where").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    lastUsedAt: timestamp("last_used_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    expiresAt: timestamp("expires_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    endedAt: timestamp("ended_at", { mode: "date", withTimezone: true }),
    endReason: text("end_reason").$type<LoginEndReason>(),
  },
  (table) => [
    index("login_user_idx").on(table.userId),
    check("login_kind_valid", sql`${table.kind} IN ('desktop', 'cli')`),
    check(
      "login_end_reason_valid",
      sql`${table.endReason} IN ('logout', 'revoked', 'expired')`
    ),
    check(
      "login_ended_has_reason",
      sql`(${table.endedAt} IS NULL) = (${table.endReason} IS NULL)`
    ),
  ]
);

export const loginRequests = createTable(
  "login_request",
  {
    requestHash: text("request_hash").notNull().primaryKey(),
    userCode: text("user_code")
      .notNull()
      .unique("login_request_user_code_uniq"),
    host: text("host").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    expiresAt: timestamp("expires_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    approvedByUserId: varchar("approved_by_user_id", {
      length: 255,
    }).references(() => users.id),
    approvedWithLoginId: varchar("approved_with_login_id", {
      length: 255,
    }).references(() => logins.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { mode: "date", withTimezone: true }),
  },
  (table) => [
    check(
      "login_request_approval_complete",
      sql`(${table.approvedByUserId} IS NULL) = (${table.approvedAt} IS NULL)`
    ),
  ]
);

export const loginLinks = createTable(
  "login_link",
  {
    id: varchar("id", { length: 255 }).notNull().primaryKey(),
    secretHash: text("secret_hash").notNull(),
    userId: varchar("user_id", { length: 255 })
      .notNull()
      .references(() => users.id),
    createdByUserId: varchar("created_by_user_id", { length: 255 })
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    expiresAt: timestamp("expires_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    usedAt: timestamp("used_at", { mode: "date", withTimezone: true }),
  },
  (table) => [index("login_link_user_idx").on(table.userId)]
);
