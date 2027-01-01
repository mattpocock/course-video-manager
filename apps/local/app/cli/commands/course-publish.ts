import { Args, Command, HelpDoc, Options, ValidationError } from "@effect/cli";
import { entityIdArg } from "../entity-id";
import {
  ConfigProvider,
  Effect,
  Layer,
  Logger,
  LogLevel,
  Option,
} from "effect";
import * as NodeContext from "@effect/platform-node/NodeContext";
import { DrizzleService } from "@/services/drizzle-service.server";
import { GitWorktreeProbeLive } from "@cvm/core/git-worktree";
import {
  commitMessageBody,
  commitMessageSummary,
} from "@cvm/core/services/commit-message";
import { JobOperationsService } from "@cvm/core/services/db-job-operations.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { CommitOperationsService } from "@/services/db-commit-operations.server";
import { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import {
  NotHeadCommitError,
  type NotHeadCommitReason,
} from "@/services/db-service-errors";
import { nudgeSidecar } from "@/services/sidecar-socket.server";
import { loadRepoEnv } from "@/packages/env";
import { NEEDS_THE_SIDECAR, requireLocalMachine } from "@/cli/local-only";
import {
  detail,
  emitObject,
  notFound,
  parseError,
  resolveCommitId,
} from "@/cli/helpers";
import { CliOutput } from "@/cli/output";
import {
  ANNOUNCE_NOTHING_BAND,
  PLACEHOLDER_FLOOR_BANDS,
} from "@/packages/course-json";
import { enqueueJob, JOB_KIND_SPECS } from "../../../sidecar/job-specs";
import { waitForPublishJob } from "./course-publish-wait";
import { jobLogPath } from "./follow-job";
import { reconcileCmd } from "./course-publish-reconcile";
import { PUBLISH_HELP } from "./course-publish-help";
import { ActingUser } from "@cvm/core/services/acting-user";

/**
 * `cvm course publish <courseId>` — the ONE write verb that
 * leaves the database.
 *
 * Publish (see GLOSSARY.md) releases main's head Commit and sets its Publish Status in progress; any
 * Unexported Video is then rendered while the landing mirrors the Commit's
 * shippable output to Dropbox (`.mp4`s + `course.json` +
 * `course.schema.json`) — the two overlap, a Video uploading as soon as its
 * own export finishes — ending in the atomic `course.json` rename (the
 * receipt): the release lands, and so does the Publish Status. A caught
 * landing failure — or a failed export — sets it failed; nothing is deleted.
 *
 * The command runs none of that itself. It ENQUEUES a `publish` Job, which the
 * Sidecar runs (`sidecar/kinds/publish.ts`, plan §3 of
 * docs/plans/background-jobs-sidecar.md) — the same Job the publish page
 * starts, in the same one-at-a-time lane, logged in the same place. `--wait`
 * follows it to the end and keeps the output contract of the in-process
 * command it replaced: the same result object, the same tagged errors and
 * exit codes.
 */

// The official SemVer 2.0.0 regex, prefixed with a required lowercase `v`.
// Source: https://semver.org (the "recommended" MAJOR.MINOR.PATCH regex).
const SEMVER_WITH_V =
  /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

/**
 * Whether `name` is a valid publish version name: a lowercase-'v' prefixed
 * SemVer (e.g. "v1.0.0", "v2.1.3-beta.1"). Exported for direct unit testing.
 */
export const isValidPublishVersionName = (name: string): boolean =>
  SEMVER_WITH_V.test(name);

/**
 * The service graph the `publish` command runs inside: enough to check the
 * Course and the name and to write the Job row. The work itself — ffmpeg,
 * Dropbox, the Version lifecycle — is the Sidecar's, so none of its services
 * are built here.
 */
const publishLayer = Layer.mergeAll(
  ActingUser.matt,
  CourseOperationsService.Default,
  CommitOperationsService.Default,
  BranchOperationsService.Default,
  JobOperationsService.Default,
  NodeContext.layer
).pipe(
  Layer.provideMerge(
    DrizzleService.Default.pipe(Layer.provide(GitWorktreeProbeLive))
  )
);

// ---------------------------------------------------------------------------
// options / args
// ---------------------------------------------------------------------------

const courseId = entityIdArg("course", "courseId");

const nameOpt = Options.text("name").pipe(
  Options.withDescription(
    "publish version name — a lowercase-'v' semver, e.g. v1.2.0"
  )
);

const descriptionOpt = Options.text("description").pipe(
  Options.withDescription(
    "free-text description carried on the Commit (required)"
  )
);

const commitOpt = Options.text("commit").pipe(
  Options.withDescription(
    "the head Commit to publish (its id or short id); refused unless it is the Main Branch's head. Default: main's head"
  )
);

const excludeTodoOpt = Options.boolean("exclude-todo").pipe(
  Options.withDescription(
    "withhold to-do Lessons from this publish (default: ship every Lesson)"
  )
);

// The Placeholder Floor, spelled as a band. Options.choice rejects any other
// spelling in the PARSER, so a malformed floor never reaches the machine gate,
// let alone a write. The default is the announce-nothing band, so omitting the
// flag publishes exactly what it published before ADR 0029 (mattpocock/personal-wiki#1007) — and the band's
// meaning is shared with `cvm course readiness` through one module, so the two
// verbs can never disagree about what `--placeholders p2` announces.
const waitOpt = Options.boolean("wait").pipe(
  Options.withDescription(
    "follow the Publish Job until it settles and print its result (default: print the queued Job and return)"
  )
);

const placeholdersOpt = Options.choice("placeholders", [
  ...PLACEHOLDER_FLOOR_BANDS,
]).pipe(
  Options.withDefault(ANNOUNCE_NOTHING_BAND),
  Options.withDescription(
    "the Placeholder Floor — the lowest Lesson Priority band whose unshippable Lessons ship as Placeholder Lessons: none | p1 | p2 | p3 (default: none)"
  )
);

export { PUBLISH_HELP };

// ---------------------------------------------------------------------------
// publish
// ---------------------------------------------------------------------------

const requireHeadCommit = (courseId: string, commitId: string) =>
  Effect.gen(function* () {
    const commitOps = yield* CommitOperationsService;
    const target = yield* resolveCommitId(commitOps, commitId).pipe(
      Effect.flatMap((id) => commitOps.getDraftOrCommitById(id)),
      Effect.catchTag("NotFoundError", () => Effect.succeed(undefined))
    );
    if (target === undefined) {
      return yield* notFound("commit", commitId);
    }
    const head = yield* commitOps.getMainHead(courseId);
    const refuse = (reason: NotHeadCommitReason) =>
      new NotHeadCommitError({
        courseId,
        commitId,
        headCommitId: head?.id ?? null,
        reason,
      });
    if (target.repoId !== courseId) return yield* refuse("other-course");
    if (target.commitState === "draft") return yield* refuse("draft");
    if (head?.id !== target.id) return yield* refuse("older-commit");
    return head;
  });

const requireMainHead = (courseId: string) =>
  Effect.gen(function* () {
    const commitOps = yield* CommitOperationsService;
    const head = yield* commitOps.getMainHead(courseId);
    if (head === undefined) {
      return yield* parseError(
        `main of Course ${courseId} is empty: nothing to Publish until a Change Request merges`,
        "course"
      );
    }
    return head;
  });

type PublishWhat = { readonly commitId: string } | { readonly mainHead: true };

export const planPublish = Effect.fn("planPublish")(function* (
  courseId: string,
  what: PublishWhat
) {
  const courseOps = yield* CourseOperationsService;
  const course = yield* courseOps
    .getCourseById(courseId)
    .pipe(Effect.catchTag("NotFoundError", () => Effect.succeed(undefined)));
  if (course === undefined) {
    return yield* notFound("course", courseId);
  }
  const head =
    "commitId" in what
      ? yield* requireHeadCommit(courseId, what.commitId)
      : yield* requireMainHead(courseId);
  return {
    course,
    release: {
      commitId: head.id,
      name: commitMessageSummary(head.message),
      description: commitMessageBody(head.message),
    },
  };
});

const runPublish = ({
  courseId,
  what,
  excludeTodo,
  placeholders,
  wait,
}: {
  readonly courseId: string;
  readonly what: PublishWhat;
  readonly excludeTodo: boolean;
  readonly placeholders: (typeof PLACEHOLDER_FLOOR_BANDS)[number];
  readonly wait: boolean;
}) => {
  const includeTodoLessons = !excludeTodo;

  // MACHINE GATE FIRST, ahead of even the name check: the Publish is run by
  // this machine's Sidecar, which renders with ffmpeg and mirrors the
  // finished videos directory to Dropbox, so on a Remote Box a
  // perfectly-formed name would not have helped. Refusing here also means no
  // Job is ever queued.
  const machine = requireLocalMachine("cvm course publish", NEEDS_THE_SIDECAR);

  const run = Effect.gen(function* () {
    const { course, release } = yield* planPublish(courseId, what);
    const { name, description } = release;

    // The one way in (plan §3.7): the same `publish` Job the publish page
    // enqueues, checked against the kind's own params schema.
    const job = yield* enqueueJob({
      id: null,
      kind: "publish",
      title: course.name,
      params: {
        courseId,
        commitId: release.commitId,
        name,
        description,
        includeTodoLessons,
        placeholders,
      },
      dependsOn: null,
      subject: { type: "course", id: courseId },
      attemptsSpent: 0,
      registry: JOB_KIND_SPECS,
    });
    // Best effort, and silent: a sidecar that is down finds the Job when it
    // starts, and the CLI's STDERR is its error contract.
    yield* nudgeSidecar().pipe(Logger.withMinimumLogLevel(LogLevel.None));
    const log = jobLogPath(job.id);

    if (!wait) {
      return yield* emitObject({
        jobId: job.id,
        status: "queued",
        commitId: release.commitId,
        name,
        description,
        log,
      });
    }

    const out = yield* CliOutput;
    const result = yield* waitForPublishJob({
      jobId: job.id,
      pollMs: 1_000,
      onProgress: (line) => out.stderr(JSON.stringify(line) + "\n"),
    });
    yield* emitObject({
      jobId: job.id,
      publishedVersionId: result.publishedVersionId,
      name,
      description,
      // WHAT THE RELEASE DID WITH EVERY LESSON. A headless run has no publish
      // page to read the two cards off, so the three Lesson Publish Status
      // counts ride out with the result: they are the only way an agent can
      // see that `--placeholders p2` announced anything, or how many Lessons
      // it left behind. Ask `cvm course readiness --placeholders <band>` for
      // the Lessons themselves.
      lessons: result.lessons,
    });
  });

  // loadRepoEnv MUST run before publishLayer is built: DrizzleService reads
  // DATABASE_URL from process.env.
  return machine.pipe(
    Effect.zipRight(Effect.sync(() => loadRepoEnv())),
    Effect.zipRight(
      run.pipe(
        Effect.provide(publishLayer),
        Effect.withConfigProvider(ConfigProvider.fromEnv())
      )
    )
  );
};

/**
 * `publish` is also the parent of `publish reconcile` (#2621, #2825).
 * `@effect/cli`
 * parses a parent's own options and args before it looks for a subcommand, so
 * the ones a Publish needs are optional to the PARSER and required here: a
 * missing one fails with the parser's own `MissingValue`, which renders as it
 * always did (ParseError, exit 3), before the machine gate.
 */
export const publishCmd = Command.make(
  "publish",
  {
    courseId: Args.optional(courseId),
    commit: Options.optional(commitOpt),
    name: Options.optional(nameOpt),
    description: Options.optional(descriptionOpt),
    excludeTodo: excludeTodoOpt,
    placeholders: placeholdersOpt,
    wait: waitOpt,
  },
  ({ courseId, commit, name, description, ...flags }) =>
    Effect.gen(function* () {
      if (Option.isSome(name) || Option.isSome(description)) {
        return yield* parseError(
          "Commit and Publish is gone: main has no Draft to Commit. Publish releases main's head Commit under the first line of its Commit Message: drop --name and --description",
          "course"
        );
      }
      if (Option.isNone(courseId)) {
        return yield* Effect.fail(ValidationError.missingValue(HelpDoc.empty));
      }
      return yield* runPublish({
        ...flags,
        courseId: courseId.value,
        what: Option.match(commit, {
          onNone: (): PublishWhat => ({ mainHead: true }),
          onSome: (commitId): PublishWhat => ({ commitId }),
        }),
      });
    })
).pipe(
  Command.withDescription(detail(PUBLISH_HELP)),
  Command.withSubcommands([reconcileCmd])
);
