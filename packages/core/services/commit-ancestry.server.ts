import { sql } from "drizzle-orm";
import { Effect } from "effect";
import { commitParents } from "../db/schema.js";
import { UnknownDBServiceError } from "./db-service-errors.js";
import type { Database } from "./drizzle-service.server.js";

export const isInHistoryOf = (
  db: Database,
  commitId: string,
  headId: string | null
) =>
  headId === null
    ? Effect.succeed(false)
    : Effect.tryPromise({
        try: () =>
          db.execute<{ found: boolean }>(
            sql`with recursive walk(id) as (
              select ${headId}::varchar as id
              union
              select cp.parent_id from ${commitParents} cp join walk on cp.commit_id = walk.id
            ) select exists(select 1 from walk where id = ${commitId}) as found`
          ),
        catch: (cause) => new UnknownDBServiceError({ cause }),
      }).pipe(Effect.map((result) => result.rows[0]?.found === true));
