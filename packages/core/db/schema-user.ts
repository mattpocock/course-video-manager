import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core";
import { createTable } from "./table-creator.js";

export type UserKind = "person" | "agent";

export const users = createTable(
  "user",
  {
    id: varchar("id", { length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text("name").notNull().unique("user_name_uniq"),
    displayName: text("display_name").notNull(),
    kind: text("kind").$type<UserKind>().notNull(),
    ownerId: varchar("owner_id", { length: 255 }),
    isAdmin: boolean("is_admin").notNull().default(false),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    deactivatedAt: timestamp("deactivated_at", {
      mode: "date",
      withTimezone: true,
    }),
  },
  (table) => [
    foreignKey({
      name: "user_owner_fk",
      columns: [table.ownerId],
      foreignColumns: [table.id],
    }),
    check("user_kind_valid", sql`${table.kind} IN ('person', 'agent')`),
    check(
      "user_owner_matches_kind",
      sql`(${table.kind} = 'agent') = (${table.ownerId} IS NOT NULL)`
    ),
    check(
      "user_admin_is_person",
      sql`NOT ${table.isAdmin} OR ${table.kind} = 'person'`
    ),
  ]
);
