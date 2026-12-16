import { Context, Layer } from "effect";

export class CurrentLogin extends Context.Tag("CurrentLogin")<
  CurrentLogin,
  { readonly loginId: string | null }
>() {
  static readonly none: Layer.Layer<CurrentLogin> = Layer.succeed(
    CurrentLogin,
    { loginId: null }
  );

  static readonly resolvedByServer: Layer.Layer<CurrentLogin> = Layer.succeed(
    CurrentLogin,
    {
      get loginId(): string | null {
        throw new Error(
          "The current Login is resolved by the server from the request's credential; the CLI read it."
        );
      },
    }
  );
}
