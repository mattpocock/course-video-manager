import { runRecorderService } from "./run-recorder-service";
import { log } from "../app/packages/log";

/**
 * The recorder service's own process, spawned on demand by the app server
 * (ADR 0053, mattpocock/personal-wiki#1033). The only place the service calls process.exit.
 */
try {
  await runRecorderService();
  process.exit(0);
} catch (error) {
  log.error("recorder service failed:", error);
  process.exit(1);
}
