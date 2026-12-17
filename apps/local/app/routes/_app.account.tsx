import { Effect, Schema } from "effect";
import { Ban, LogOut, Monitor, Terminal } from "lucide-react";
import { Form, useFetcher } from "react-router";
import { ActingUser } from "@cvm/core/services/acting-user";
import { Button } from "@/components/ui/button";
import { listMyLogins, revokeMyLogin } from "@/features/sign-in/sign-in.server";
import { makeAction, makeLoader } from "@/services/route-action.server";
import type { Route } from "./+types/_app.account";

export const meta: Route.MetaFunction = () => [{ title: "CVM - Account" }];

export const loader = makeLoader({
  effect: () =>
    Effect.gen(function* () {
      const user = yield* ActingUser;
      return {
        user: { name: user.name, displayName: user.displayName },
        logins: yield* listMyLogins,
      };
    }),
});

export const action = makeAction({
  input: "formData",
  errors: { NotFoundError: 404 },
  effect: ({ payload, request }) =>
    Effect.flatMap(
      Schema.decodeUnknown(Schema.Struct({ id: Schema.String }))(payload),
      ({ id }) => revokeMyLogin(request, id)
    ),
});

const formatDate = (value: Date): string => value.toLocaleDateString();

export default function Account({ loaderData }: Route.ComponentProps) {
  const { user, logins } = loaderData;
  const fetcher = useFetcher();

  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground">
      <div className="p-8 max-w-3xl">
        <h1 className="text-3xl font-bold mb-2">Account</h1>
        <p className="text-muted-foreground mb-6">
          Signed in as <span className="font-medium">{user.displayName}</span> (
          <code className="font-mono">{user.name}</code>).
        </p>

        <Form method="post" action="/sign-out" className="mb-10">
          <Button type="submit" variant="outline">
            <LogOut className="w-4 h-4" />
            Sign out of this device
          </Button>
        </Form>

        <h2 className="text-xl font-semibold mb-2">Logins</h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Each device or machine you are signed in on. Each renews when used and
          ends after 90 days unused. Revoke one you no longer have.
        </p>
        <div className="space-y-2">
          {logins.map((login) => (
            <div
              key={login.id}
              className="flex items-center justify-between gap-4 p-4 border rounded-lg"
            >
              <div className="min-w-0 flex items-center gap-3">
                {login.kind === "desktop" ? (
                  <Monitor className="w-4 h-4 text-muted-foreground shrink-0" />
                ) : (
                  <Terminal className="w-4 h-4 text-muted-foreground shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="font-medium truncate">
                    {login.where}
                    {login.current && (
                      <span className="ml-2 text-xs text-muted-foreground">
                        this device
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground font-mono">
                    {login.kind} · {login.id}
                  </div>
                </div>
              </div>
              <div className="text-xs text-muted-foreground text-right shrink-0 space-y-0.5">
                <div>made {formatDate(login.createdAt)}</div>
                <div>last used {formatDate(login.lastUsedAt)}</div>
                <div>ends {formatDate(login.expiresAt)} if unused</div>
              </div>
              <fetcher.Form method="post" className="shrink-0">
                <input type="hidden" name="id" value={login.id} />
                <Button
                  type="submit"
                  variant="outline"
                  size="sm"
                  disabled={fetcher.state !== "idle"}
                >
                  <Ban className="w-3.5 h-3.5" />
                  Revoke
                </Button>
              </fetcher.Form>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
