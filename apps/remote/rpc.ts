import { TransportError } from "@cvm/core/rpc/rpc-errors";
import {
  BRANCH_HEADER,
  encodeRpcError,
  type RpcResponse,
} from "@cvm/core/rpc/wire";
import { Cause, Context, Effect, Exit } from "effect";
import type { Context as HonoContext } from "hono";
import type { DomainServices } from "@cvm/core/layer";
import { ActingUser, type User } from "@cvm/core/services/acting-user";
import { CurrentLogin } from "@cvm/core/services/current-login";
import {
  DrizzleService,
  type Database,
} from "@cvm/core/services/drizzle-service.server";
import {
  authorize,
  authorizeOnAnyCourse,
} from "@cvm/core/services/authorize.server";
import { isCourseAction, type Action } from "@cvm/core/features/users/actions";
import {
  authorizeRead,
  type ReadKind,
  type ReadTarget,
} from "@cvm/core/services/course-read.server";
import {
  type OffTargetBranchError,
  type NotAllowedError,
  type UnknownDBServiceError,
} from "@cvm/core/services/db-service-errors";
import { MAIN_BRANCH_NAME } from "@cvm/core/services/commit";
import { redirectToBranch } from "@cvm/core/services/branch-redirect.server";
import {
  reportNote,
  TargetBranch,
  type TargetBranchRequest,
} from "@cvm/core/services/target-branch";
import type { RemoteRuntime } from "./runtime.js";
import { actingUserOf, currentLoginOf } from "./auth.js";

const declaredActions = new WeakMap<object, Action | "public">();

export const declaredActionOf = (
  handler: object
): Action | "public" | undefined => declaredActions.get(handler);

export const declare = <H extends object>(
  action: Action | "public",
  handler: H
): H => {
  declaredActions.set(handler, action);
  return handler;
};

export type Narrow<A> = (
  db: Database,
  value: A,
  args: ReadonlyArray<unknown>
) => Effect.Effect<A, UnknownDBServiceError | NotAllowedError, ActingUser>;

export interface CourseRead<A = unknown> {
  readonly _tag: "CourseRead";
  readonly targets: (args: ReadonlyArray<unknown>) => ReadonlyArray<ReadTarget>;
  readonly narrow?: Narrow<A>;
}

export type RouteAccess =
  | Action
  | {
      readonly targets: ReadonlyArray<ReadTarget>;
      readonly narrow?: (
        db: Database,
        value: unknown
      ) => Effect.Effect<
        unknown,
        UnknownDBServiceError | NotAllowedError,
        ActingUser
      >;
    };

type SuccessOf<F> = F extends (
  ...args: never[]
) => Effect.Effect<infer A, unknown, unknown>
  ? A
  : never;

const idsAt = (value: unknown): ReadonlyArray<unknown> =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

export const reads = <A = unknown>(
  ...named: ReadonlyArray<readonly [kind: ReadKind, at: number]>
): CourseRead<A> => ({
  _tag: "CourseRead",
  targets: (args) =>
    named.flatMap(([kind, at]) => idsAt(args[at]).map((id) => ({ kind, id }))),
});

export const readsThenNarrows = <A>(
  narrow: Narrow<A>,
  read: CourseRead<A> = reads<A>()
): CourseRead<A> => ({ ...read, narrow });

const onBranch = (access: RouteAccess, branch: string | null): RouteAccess =>
  branch !== null &&
  branch !== MAIN_BRANCH_NAME &&
  (access === "draft.edit" || access === "commit.create")
    ? "branch.edit"
    : access;

const authorizeRoute = (access: RouteAccess) =>
  Effect.flatMap(DrizzleService, (db) =>
    typeof access !== "string"
      ? authorizeRead(db, access.targets)
      : isCourseAction(access)
        ? authorizeOnAnyCourse(db, access)
        : authorize(db, access, null)
  );

const narrowed = <A, E, R>(
  access: RouteAccess,
  effect: Effect.Effect<A, E, R>
): Effect.Effect<
  unknown,
  E | UnknownDBServiceError | NotAllowedError,
  R | DrizzleService | ActingUser
> => {
  if (typeof access === "string" || access.narrow === undefined) return effect;
  const narrow = access.narrow;
  return Effect.flatMap(effect, (value) =>
    Effect.flatMap(DrizzleService, (db) => narrow(db, value))
  );
};

/**
 * Run one domain Effect and turn BOTH of its channels into the wire envelope.
 *
 * This is the whole of the Effect/HTTP boundary. A typed failure keeps its tag
 * and its fields; a defect becomes an `UnknownDBServiceError` with a fixed
 * message, because a defect on a deployed box is a stack trace and possibly a
 * SQL statement, and neither is the caller's business.
 *
 * It is also where a request's Acting User is provided: the User its token
 * authenticated as, so every write the call makes knows who made it. Beside
 * it, the Login the request was made with (null for an Agent Key). And it
 * asks `authorize` for the route's declared Action before anything runs; a
 * Course read asks about the Courses of the entities it names, and narrows
 * its answer after.
 *
 * A request that names a Target Branch (`cvm --branch`, #3029) runs with it
 * provided, and its answer carries back where its writes landed. One that
 * names none runs with an unnamed Target Branch: it reads main, and any
 * write to a Course is refused, listing the Course's Branches (#3040).
 */
export const runRpc = async <A, E>(
  runtime: RemoteRuntime,
  actingUser: User,
  access: RouteAccess,
  effect: Effect.Effect<
    A,
    E,
    DomainServices | DrizzleService | ActingUser | CurrentLogin
  >,
  loginId: string | null = null,
  branch: string | null = null
): Promise<RpcResponse<unknown>> => {
  const target =
    branch === null ? TargetBranch.unnamed() : TargetBranch.named(branch);
  const run = Effect.zipRight(
    authorizeRoute(onBranch(access, branch)),
    narrowed(access, effect)
  ).pipe(
    Effect.provideService(ActingUser, actingUser),
    Effect.provideService(CurrentLogin, { loginId })
  );
  const exit = await runtime.runPromiseExit(
    Effect.provideService(run, TargetBranch, target)
  );
  return withBranchEcho(toRpcResponse(exit), target);
};

export const branchOf = (c: HonoContext): string | null => {
  const named = c.req.header(BRANCH_HEADER)?.trim();
  return named ? named : null;
};

const withBranchEcho = (
  response: RpcResponse<unknown>,
  target: TargetBranchRequest
): RpcResponse<unknown> =>
  target.name === null || !response.ok
    ? response
    : {
        ...response,
        branch: {
          landedOn: [...target.report.landedOn],
          notes: target.report.notes,
        },
      };

const MAX_REDIRECTS = 2;

const redirecting = <E, R>(
  call: (args: ReadonlyArray<unknown>) => Effect.Effect<unknown, E, R>,
  args: ReadonlyArray<unknown>,
  attemptsLeft = MAX_REDIRECTS
): Effect.Effect<unknown, E | UnknownDBServiceError, R | DrizzleService> =>
  Effect.catchIf(
    call(args),
    (error): error is E & OffTargetBranchError =>
      attemptsLeft > 0 &&
      typeof error === "object" &&
      error !== null &&
      (error as { _tag?: unknown })._tag === "OffTargetBranchError",
    (refused) =>
      Effect.flatMap(DrizzleService, (db) =>
        redirectToBranch(db, args, refused)
      ).pipe(
        Effect.flatMap((redirected) =>
          redirected === undefined
            ? Effect.fail(refused)
            : Effect.zipRight(
                Effect.forEach(redirected.notes, reportNote),
                redirecting(call, redirected.args, attemptsLeft - 1)
              )
        )
      )
  );

export const runPublicRpc = async <A, E>(
  runtime: RemoteRuntime,
  effect: Effect.Effect<A, E, DomainServices | DrizzleService>
): Promise<RpcResponse<A>> =>
  toRpcResponse(await runtime.runPromiseExit(effect));

const toRpcResponse = <A, E>(exit: Exit.Exit<A, E>): RpcResponse<A> => {
  if (Exit.isSuccess(exit)) return { ok: true, value: exit.value };

  const failure = Cause.failureOption(exit.cause);
  return {
    ok: false,
    error: encodeRpcError(failure._tag === "Some" ? failure.value : undefined),
  };
};

/**
 * Anything on a service that answers with an Effect — i.e. a domain call. It
 * may need the Acting User and the current Login, which `runRpc` provides,
 * and nothing else.
 */
type ServiceMethod = (
  ...args: never[]
) => Effect.Effect<unknown, unknown, ActingUser | CurrentLogin>;

type PublicServiceMethod = (
  ...args: never[]
) => Effect.Effect<unknown, unknown>;

type PublicMethodsOf<S> = {
  [K in keyof S]: S[K] extends PublicServiceMethod ? K : never;
}[keyof S];

/** The names of `S`'s domain calls. Plain fields (`_tag`) are excluded. */
type MethodsOf<S> = {
  [K in keyof S]: S[K] extends ServiceMethod ? K : never;
}[keyof S];

/**
 * One endpoint: name a service and one of its methods, and the request body's
 * ARGUMENT ARRAY is spread into it.
 *
 * That is the whole route. It is written once and generically because both
 * sides of the call already derive their types from the SAME service interface
 * in `@cvm/core` — the client's method signatures are checked against it (see
 * `app/cli/rpc-layer.ts`), and here the arguments are simply passed along. A
 * route that re-declared the argument shape would be a third copy of a
 * signature TypeScript is already checking twice, and the copy that drifts.
 *
 * So adding a verb is one line here and one line in the CLI's layer. There is
 * no request-shape design discussion, which is the point: the API is the CLI's
 * transport, not a resource model.
 */
export const forward = <S extends DomainServices, K extends MethodsOf<S>>(
  runtime: RemoteRuntime,
  tag: Context.Tag<S, S>,
  method: K,
  action?: Exclude<Action, "course.read"> | CourseRead<SuccessOf<S[K]>>
) => {
  const handler = async (c: HonoContext) => {
    const parsed = await argumentsOf(c, method);
    if (!parsed.ok) return parsed.response;
    const { args } = parsed;

    const body: RpcResponse<unknown> = await runRpc(
      runtime,
      actingUserOf(c),
      accessOf(action, args),
      redirecting(
        (redirected) =>
          Effect.flatMap(tag, (service) =>
            (
              service[method] as (
                ...a: ReadonlyArray<unknown>
              ) => Effect.Effect<unknown, unknown, ActingUser | CurrentLogin>
            )(...redirected)
          ),
        args
      ),
      currentLoginOf(c),
      branchOf(c)
    );
    return c.json(body);
  };
  return action === undefined
    ? handler
    : declare(typeof action === "string" ? action : "course.read", handler);
};

const accessOf = <A>(
  action: Exclude<Action, "course.read"> | CourseRead<A> | undefined,
  args: ReadonlyArray<unknown>
): RouteAccess =>
  action === undefined
    ? "admin"
    : typeof action === "string"
      ? action
      : { targets: action.targets(args), narrow: bindNarrow(action, args) };

const bindNarrow =
  <A>(action: CourseRead<A>, args: ReadonlyArray<unknown>) =>
  (db: Database, value: unknown) =>
    action.narrow === undefined
      ? Effect.succeed(value)
      : action.narrow(db, value as A, args);

export const forwardPublic = <
  S extends DomainServices,
  K extends PublicMethodsOf<S>,
>(
  runtime: RemoteRuntime,
  tag: Context.Tag<S, S>,
  method: K
) => {
  const handler = async (c: HonoContext) => {
    const parsed = await argumentsOf(c, method);
    if (!parsed.ok) return parsed.response;
    const { args } = parsed;

    const body: RpcResponse<unknown> = await runPublicRpc(
      runtime,
      Effect.flatMap(tag, (service) =>
        (
          service[method] as (
            ...a: ReadonlyArray<unknown>
          ) => Effect.Effect<unknown, unknown>
        )(...args)
      )
    );
    return c.json(body);
  };
  return declare("public", handler);
};

const argumentsOf = async (c: HonoContext, method: PropertyKey) => {
  const args: unknown = await c.req.json().catch(() => null);
  if (Array.isArray(args)) {
    const list: ReadonlyArray<unknown> = args;
    return { ok: true as const, args: list };
  }
  const body: RpcResponse<never> = {
    ok: false,
    error: encodeRpcError(
      new TransportError({
        message: `${String(method)} expects a JSON array of arguments`,
      })
    ),
  };
  return { ok: false as const, response: c.json(body, 400) };
};
