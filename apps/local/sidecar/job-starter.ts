import { Data, Effect } from "effect";
import { ActingUser, type User } from "@cvm/core/services/acting-user";
import type {
  Job,
  JobOperationsService,
} from "@cvm/core/services/db-job-operations.server";
import { RunningJob } from "@cvm/core/services/running-job";
import type { EnqueueJob } from "./job-kind";

export class JobStarterDeactivatedError extends Data.TaggedError(
  "JobStarterDeactivatedError"
)<{
  readonly jobId: string;
  readonly userId: string;
  readonly message: string;
}> {}

export const makeRunAsStarter =
  (opts: {
    readonly ops: Pick<JobOperationsService, "findJobStarter">;
    readonly enqueueAs: (user: User) => EnqueueJob;
  }) =>
  (job: Pick<Job, "id" | "startedById">) =>
  <A, E, R>(work: (enqueue: EnqueueJob) => Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const startedById = job.startedById;
      const user =
        startedById === null
          ? yield* ActingUser
          : yield* opts.ops.findJobStarter(startedById);
      if (user === null) {
        return yield* new JobStarterDeactivatedError({
          jobId: job.id,
          userId: startedById ?? "",
          message: `The User who started this Job (${startedById}) has been deactivated, so it does not run`,
        });
      }
      return yield* work(opts.enqueueAs(user)).pipe(
        Effect.provideService(ActingUser, user),
        Effect.provideService(RunningJob, { id: job.id })
      );
    });

export type RunAsStarter = ReturnType<typeof makeRunAsStarter>;
