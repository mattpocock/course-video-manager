import { writeFileSync } from "node:fs";
import { domainServicesLayer } from "@cvm/core/layer";
import { DrizzleService } from "@cvm/core/services/drizzle-service.server";
import { LoginOperationsService } from "@cvm/core/services/db-login-operations.server";
import { UserOperationsService } from "@cvm/core/services/db-user-operations.server";
import { ActingUser } from "@cvm/core/services/acting-user";
import { CurrentLogin } from "@cvm/core/services/current-login";
import { GitWorktreeProbeLive } from "@cvm/core/git-worktree";
import { Effect, Layer, ManagedRuntime } from "effect";
import { verifyCloneFromEnv } from "@/cli/verify-clone";

const fail = (message: string): never => {
  process.stderr.write(`verify-sign-in: ${message}\n`);
  process.exit(1);
};

const stateFile =
  process.argv[2] ?? fail("usage: verify-sign-in.ts <state file>");

const verdict = verifyCloneFromEnv();
if (!verdict.ok) fail(`refusing to start: ${verdict.reason}`);

const runtime = ManagedRuntime.make(
  domainServicesLayer.pipe(
    Layer.provideMerge(
      DrizzleService.Default.pipe(Layer.provide(GitWorktreeProbeLive))
    )
  )
);

const signedIn = await runtime.runPromise(
  Effect.gen(function* () {
    const users = yield* UserOperationsService;
    const logins = yield* LoginOperationsService;
    const link = yield* users
      .createLoginLink(ActingUser.mattUser.name)
      .pipe(Effect.provide(Layer.merge(ActingUser.matt, CurrentLogin.none)));
    return yield* logins.redeemLinkOnDesktop(link.loginLink.secret, {
      where: "verify-cvm browser",
    });
  })
);

writeFileSync(
  stateFile,
  JSON.stringify({ secret: signedIn.login.secret }) + "\n",
  { mode: 0o600 }
);
await runtime.dispose();
process.stdout.write(
  `verify-sign-in: signed in as ${signedIn.user.name} on this run's clone\n`
);
