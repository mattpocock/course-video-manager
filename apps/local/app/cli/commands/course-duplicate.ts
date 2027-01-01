import { Command, Options } from "@effect/cli";
import { Data, Effect, FiberRef, Logger, LogLevel } from "effect";
import { checkDuplicateCourseName } from "@/services/course-duplicate-name";
import { nudgeSidecar } from "@/services/sidecar-socket.server";
import {
  COURSE_ROWS_COPIED_EVENT,
  CourseRowsCopied,
  DUPLICATE_COURSE_JOB_KIND,
  duplicateCourseJobParams,
} from "@/features/jobs/duplicate-course-job";
import {
  NEEDS_THE_SIDECAR_TO_DUPLICATE,
  requireLocalMachine,
} from "@/cli/local-only";
import { detail, emitObject, notFound, parseError } from "@/cli/helpers";
import { CliOutput } from "@/cli/output";
import { CliBranch } from "@/cli/branch-flag";
import { entityIdArg } from "../entity-id";
import { enqueueJob, JOB_KIND_SPECS } from "../../../sidecar/job-specs";
import { withFootageJobs } from "./footage-jobs";
import { followJob, jobLogPath, type RecordedJobError } from "./follow-job";

export class CourseDuplicateFailedError extends Data.TaggedError(
  "CourseDuplicateFailedError"
)<{
  readonly jobId: string;
  readonly message: string;
  readonly failedWith: string | null;
}> {}

export class CourseDuplicateRefusedError extends Data.TaggedError(
  "CourseDuplicateRefusedError"
)<{
  readonly jobId: string;
  readonly message: string;
  readonly failedWith: string;
}> {}

export class CourseDuplicateInterruptedError extends Data.TaggedError(
  "CourseDuplicateInterruptedError"
)<{ readonly jobId: string; readonly message: string }> {}

export class CourseDuplicateLostError extends Data.TaggedError(
  "CourseDuplicateLostError"
)<{ readonly jobId: string; readonly message: string }> {}

const DUPLICATE_HELP = `Duplicate a Course under a new name: a 'duplicate-course' Job for this
machine's Sidecar copies its rows (Sections, Lessons, Videos, Clips, Clip
Mockups, Learning Goals...) and every Video's Clip Mockup frames and Video
Files. The same Job the Duplicate Course modal enqueues.

WHICH TREE IT COPIES
  --branch <name>   that Branch's Draft. An unknown or closed Branch is
                    refused (exit 3), naming the open Branches.
  no --branch       main's head. While main is empty (no Change Request has
                    merged yet), the 'draft' Branch's Draft. With neither,
                    the copy is an empty Course and 'copiedFrom' is null.

  The copy's work lands on its own 'draft' Branch; its main starts empty.

OUTPUT
  Waits for the Job and prints { courseId, name, copiedFrom, videos }, where
  copiedFrom is { branch } or null. With --no-wait, prints the queued Job's
  id and log path instead.

ERRORS
  exit 2  no such Course
  exit 3  the name is the source's own or another Course's
          (DuplicateCourseNameError), or the Job refused the --branch
          (CourseDuplicateRefusedError, failedWith BranchRefusedError)
  exit 4  the Job failed (CourseDuplicateFailedError names what with)
  exit 7  not the author's machine (LocalOnlyCommandError)

EXAMPLES
  cvm course duplicate --name "Workshop (Copy)" <courseId>
  cvm course duplicate --branch rework --name "Workshop rework" <courseId>
  cvm course duplicate --no-wait --name "Workshop (Copy)" <courseId>`;

const nameOption = Options.text("name").pipe(
  Options.withDescription("the new Course's name")
);

const noWaitOption = Options.boolean("no-wait").pipe(
  Options.withDescription(
    "enqueue the duplicate-course Job and print its id, without waiting for it"
  )
);

const REFUSALS = new Set(["BranchRefusedError", "DuplicateCourseNameError"]);

const rebuildFailure = (jobId: string, error: RecordedJobError) => {
  const message = error.message ?? "the duplicate failed";
  return error.tag !== null && REFUSALS.has(error.tag)
    ? new CourseDuplicateRefusedError({
        jobId,
        message,
        failedWith: error.tag,
      })
    : new CourseDuplicateFailedError({
        jobId,
        message,
        failedWith: error.tag,
      });
};

const waitForDuplicate = (jobId: string) =>
  Effect.flatMap(CliOutput, (out) =>
    followJob({
      jobId,
      pollMs: 1_000,
      result: { event: COURSE_ROWS_COPIED_EVENT, schema: CourseRowsCopied },
      failed: (recorded) => rebuildFailure(jobId, recorded),
      interrupted: (job) =>
        new CourseDuplicateInterruptedError({
          jobId: job.id,
          message: `the duplicate Job ${job.id} was cut off (its Sidecar stopped). Delete the archived copy, if any, and run 'cvm course duplicate' again.`,
        }),
      lost: (reason, id) =>
        new CourseDuplicateLostError({
          jobId: id,
          message:
            reason === "missing"
              ? `no Job ${id}: it was never enqueued, or was deleted`
              : `the duplicate Job ${id} succeeded but did not record its Course`,
        }),
      onWaiting: () =>
        out.stderr(
          JSON.stringify({
            event: "waiting",
            message:
              "the sidecar is not running: the copy starts when it does (`pnpm dev` or `pnpm start` runs it)",
          }) + "\n"
        ),
    })
  );

export const duplicateCmd = Command.make(
  "duplicate",
  {
    courseId: entityIdArg("course", "courseId"),
    name: nameOption,
    noWait: noWaitOption,
  },
  ({ courseId, name: rawName, noWait }) =>
    Effect.gen(function* () {
      yield* requireLocalMachine(
        "cvm course duplicate",
        NEEDS_THE_SIDECAR_TO_DUPLICATE
      );
      const name = rawName.trim();
      if (name === "") {
        return yield* parseError("--name cannot be empty", "course");
      }
      yield* checkDuplicateCourseName({ sourceCourseId: courseId, name }).pipe(
        Effect.catchTag("NotFoundError", () => notFound("course", courseId))
      );
      const branch = yield* FiberRef.get(CliBranch);
      const newCourseId = crypto.randomUUID();

      const run = Effect.gen(function* () {
        const job = yield* enqueueJob({
          id: null,
          kind: DUPLICATE_COURSE_JOB_KIND,
          title: name,
          params: duplicateCourseJobParams({
            sourceCourseId: courseId,
            name,
            newCourseId,
            branchParam: branch?.name ?? null,
          }),
          subject: { type: "course", id: newCourseId },
          attemptsSpent: 0,
          dependsOn: null,
          registry: JOB_KIND_SPECS,
        });
        yield* nudgeSidecar().pipe(Logger.withMinimumLogLevel(LogLevel.None));

        if (noWait) {
          return yield* emitObject({
            jobId: job.id,
            status: "queued",
            courseId: newCourseId,
            log: jobLogPath(job.id),
          });
        }

        const rows = yield* waitForDuplicate(job.id);
        yield* emitObject({
          courseId: rows.courseId,
          name,
          copiedFrom: rows.copiedFrom ?? null,
          videos: rows.videos.length,
        });
      });

      return yield* withFootageJobs(run);
    })
).pipe(Command.withDescription(detail(DUPLICATE_HELP)));
