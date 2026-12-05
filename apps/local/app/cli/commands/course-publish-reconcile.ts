import { Command } from "@effect/cli";
import { ConfigProvider, Effect, Layer } from "effect";
import * as NodeContext from "@effect/platform-node/NodeContext";
import { DrizzleService } from "@/services/drizzle-service.server";
import { GitWorktreeProbeLive } from "@cvm/core/git-worktree";
import { JobOperationsService } from "@cvm/core/services/db-job-operations.server";
import { CourseOperationsService } from "@/services/db-course-operations.server";
import { VersionOperationsService } from "@/services/db-version-operations.server";
import { LinkAuthOperationsService } from "@/services/db-link-auth-operations.server";
import { reconcilePublish } from "@/services/publish-reconcile.server";
import { loadRepoEnv } from "@/packages/env";
import { requireLocalMachine } from "@/cli/local-only";
import { detail, emitObject } from "@/cli/helpers";
import { entityIdArg } from "../entity-id";

const NEEDS_THE_RECEIPT =
  "it reads the course.json receipt from Dropbox with this machine's Dropbox credentials before it changes anything";

const reconcileLayer = Layer.mergeAll(
  CourseOperationsService.Default,
  VersionOperationsService.Default,
  LinkAuthOperationsService.Default,
  JobOperationsService.Default,
  NodeContext.layer
).pipe(
  Layer.provideMerge(
    DrizzleService.Default.pipe(Layer.provide(GitWorktreeProbeLive))
  )
);

const RECONCILE_HELP = `Reconcile the course's Publish that was cut off mid-run.

A Publish cut off after it started (its Sidecar stopped or died) ends
"interrupted" and leaves its Commit with Publish Status "in progress". While
it is, no new Publish can start. This reads the course.json receipt in
Dropbox, as the publish page's banner does:

  the receipt names the Commit   Publish Status becomes "landed": the release
                                 is out.
  the receipt is absent, or      Publish Status becomes "failed". The Commit
  names another Commit           stays: Publish it again while it is the head.

Nothing is deleted.

REFUSALS (PublishReconcileRefusedError, exit 3, nothing changed)
  reason "publish-in-flight"   this course's Publish is queued or running; it
                               lands or fails on its own.
  reason "receipt-unreadable"  Dropbox could not be read (no credentials, an
                               unreadable receipt), so whether the release
                               landed is unknown. The Commit is left in
                               progress.
  No Publish in progress at all is NotFoundError, exit 2.

LOCAL-ONLY
  It reads the receipt with this machine's Dropbox credentials. On any other
  box it is refused: LocalOnlyCommandError, exit 7.

OUTPUT
  { commitId, name, publishStatus }: the Commit and its Publish Status now,
  "landed" or "failed".

'cvm course publish discard' is an alias of this verb, kept until the
contract step.

EXAMPLES
  cvm course publish reconcile course_123`;

const DISCARD_HELP = `Alias of 'cvm course publish reconcile', kept until the contract step.

Discard is gone: a Publish cut off mid-run is reconciled against the
course.json receipt instead, landed or failed, and no Commit is deleted. See
'cvm course publish reconcile --help'.

EXAMPLES
  cvm course publish reconcile course_123`;

const makeReconcileCmd = (verb: "reconcile" | "discard", help: string) =>
  Command.make(
    verb,
    { courseId: entityIdArg("course", "courseId") },
    ({ courseId }) =>
      requireLocalMachine(`cvm course publish ${verb}`, NEEDS_THE_RECEIPT).pipe(
        Effect.zipRight(Effect.sync(() => loadRepoEnv())),
        Effect.zipRight(
          reconcilePublish({ courseId }).pipe(
            Effect.flatMap(emitObject),
            Effect.provide(reconcileLayer),
            Effect.withConfigProvider(ConfigProvider.fromEnv())
          )
        )
      )
  ).pipe(Command.withDescription(detail(help)));

export const reconcileCmd = makeReconcileCmd("reconcile", RECONCILE_HELP);

export const discardAliasCmd = makeReconcileCmd("discard", DISCARD_HELP);
