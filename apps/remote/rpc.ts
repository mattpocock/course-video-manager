import { TransportError } from "@cvm/core/rpc/rpc-errors";
import { encodeRpcError, type RpcResponse } from "@cvm/core/rpc/wire";
import { Cause, Context, Effect, Exit } from "effect";
import type { Context as HonoContext } from "hono";
import type { DomainServices } from "@cvm/core/layer";
import { ActingUser, type User } from "@cvm/core/services/acting-user";
import { CurrentLogin } from "@cvm/core/services/current-login";
import { DrizzleService } from "@cvm/core/services/drizzle-service.server";
import {
  authorize,
  authorizeOnAnyCourse,
} from "@cvm/core/services/authorize.server";
import { isCourseAction, type Action } from "@cvm/core/features/users/actions";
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

const authorizeRoute = (action: Action) =>
  Effect.flatMap(DrizzleService, (db) =>
    isCourseAction(action)
      ? authorizeOnAnyCourse(db, action)
      : authorize(db, action, null)
  );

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
 * asks `authorize` for the route's declared Action before anything runs.
 */
export const runRpc = async <A, E>(
  runtime: RemoteRuntime,
  actingUser: User,
  action: Action,
  effect: Effect.Effect<
    A,
    E,
    DomainServices | DrizzleService | ActingUser | CurrentLogin
  >,
  loginId: string | null = null
): Promise<RpcResponse<A>> => {
  const exit = await runtime.runPromiseExit(
    Effect.zipRight(authorizeRoute(action), effect).pipe(
      Effect.provideService(ActingUser, actingUser),
      Effect.provideService(CurrentLogin, { loginId })
    )
  );
  return toRpcResponse(exit);
};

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
  action?: Action
) => {
  const handler = async (c: HonoContext) => {
    const parsed = await argumentsOf(c, method);
    if (!parsed.ok) return parsed.response;
    const { args } = parsed;

    const body: RpcResponse<unknown> = await runRpc(
      runtime,
      actingUserOf(c),
      action ?? "admin",
      Effect.flatMap(tag, (service) =>
        (
          service[method] as (
            ...a: ReadonlyArray<unknown>
          ) => Effect.Effect<unknown, unknown, ActingUser | CurrentLogin>
        )(...args)
      ),
      currentLoginOf(c)
    );
    return c.json(body);
  };
  return action === undefined ? handler : declare(action, handler);
};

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
