import { Context, Layer, type Effect } from "effect";
import type {
  LoginCollection,
  LoginOperationsService,
  LoginSummary,
  StartedLoginRequest,
} from "@/services/db-login-operations.server";
import type {
  AuthenticationError,
  SchemaVersionMismatchError,
  TransportError,
} from "@cvm/core/rpc/rpc-errors";
import type {
  LoginRequestLimitError,
  NotFoundError,
} from "@/services/db-service-errors";
import {
  callRpc,
  makeRpcClient,
  rpcMethod,
  type RemoteService,
  type RpcClient,
  type RpcClientConfig,
} from "./rpc-client";

type WireError =
  AuthenticationError | SchemaVersionMismatchError | TransportError;

export const loginService = (client: RpcClient) =>
  ({
    _tag: "LoginOperationsService",
    approveRequest: rpcMethod((json) =>
      client.rpc.login.approveRequest.$post({ json })
    ),
    listLogins: rpcMethod((json) =>
      client.rpc.login.listLogins.$post({ json })
    ),
    revokeLogin: rpcMethod((json) =>
      client.rpc.login.revokeLogin.$post({ json })
    ),
    logout: rpcMethod((json) => client.rpc.login.logout.$post({ json })),
  }) satisfies RemoteService<LoginOperationsService>;

type RedeemedLoginLink = Extract<LoginCollection, { status: "collected" }>;

export class LoginClient extends Context.Tag("LoginClient")<
  LoginClient,
  {
    readonly apiUrl: string;
    readonly start: (params: {
      readonly host: string;
    }) => Effect.Effect<
      StartedLoginRequest,
      LoginRequestLimitError | WireError
    >;
    readonly collect: (
      requestId: string
    ) => Effect.Effect<LoginCollection, NotFoundError | WireError>;
    readonly redeemLink: (
      secret: string,
      params: { readonly host: string }
    ) => Effect.Effect<RedeemedLoginLink, NotFoundError | WireError>;
    readonly logout: (
      secret: string
    ) => Effect.Effect<LoginSummary, NotFoundError | WireError>;
  }
>() {}

export const loginClientLayer = (
  config: RpcClientConfig,
  client: RpcClient
): Layer.Layer<LoginClient> =>
  Layer.succeed(LoginClient, {
    apiUrl: config.baseUrl,
    start: (params) =>
      callRpc<StartedLoginRequest>(
        (json) => client["login-request"].start.$post({ json }),
        params
      ),
    collect: (requestId) =>
      callRpc<LoginCollection>(
        (json) => client["login-request"].collect.$post({ json }),
        requestId
      ),
    redeemLink: (secret, params) =>
      callRpc<RedeemedLoginLink>(
        (json) => client["login-link"].redeem.$post({ json }),
        secret,
        params
      ),
    logout: (secret) =>
      callRpc<LoginSummary>((json) =>
        makeRpcClient({ ...config, token: secret }).rpc.login.logout.$post({
          json,
        })
      ),
  });
