import { Effect } from "effect";
import {
  createClipService,
  type ClipService,
  type ClipServiceEvent,
} from "@/services/clip-service";
import {
  handleClipServiceEvent,
  type LoggerAdapter,
} from "@/services/clip-service-handler";
import { noopLogger } from "@/services/clip-service-handler.helpers";
import type { Database } from "@/services/drizzle-service.server";
import { ActingUser } from "@cvm/core/services/acting-user";

/**
 * Creates a ClipService that calls the handler directly with the provided
 * database instance. Used for testing with PGlite.
 *
 * @param db - Drizzle database instance
 */
export function createDirectClipService(
  db: Database,
  logger?: LoggerAdapter
): ClipService {
  const send = (event: ClipServiceEvent): Promise<unknown> => {
    return Effect.runPromise(
      handleClipServiceEvent(db, event, logger ?? noopLogger).pipe(
        Effect.provide(ActingUser.test)
      )
    );
  };

  return createClipService(send);
}
