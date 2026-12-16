import { Button } from "@/components/ui/button";
import {
  approveLoginRequest,
  loadLoginRequest,
} from "@/features/logins/login-request-approval.server";
import { makeAction, makeLoader } from "@/services/route-action.server";
import { Check, Terminal } from "lucide-react";
import { useFetcher } from "react-router";
import type { Route } from "./+types/_app.login-requests.$code";

export const meta: Route.MetaFunction = () => [
  { title: "CVM - Approve a login" },
];

export const loader = makeLoader({
  effect: ({ params }) => loadLoginRequest(params.code ?? ""),
});

export const action = makeAction({
  input: "none",
  effect: ({ params }) => approveLoginRequest(params.code ?? ""),
});

export default function ApproveLoginRequest({
  loaderData,
  params,
}: Route.ComponentProps) {
  const fetcher = useFetcher<typeof action>();
  const request = loaderData;
  const approved = fetcher.data?.approved ?? null;
  const error = fetcher.data?.error ?? null;

  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground">
      <div className="p-8 max-w-xl">
        <h1 className="text-3xl font-bold mb-2">Approve a login</h1>
        {request === null ? (
          <p className="text-muted-foreground">
            No login is waiting with the code{" "}
            <code className="font-mono">{params.code}</code>. It may have
            expired (codes last 10 minutes) or been approved already. Run{" "}
            <code className="font-mono">cvm login</code> again.
          </p>
        ) : approved !== null ? (
          <p className="flex items-center gap-2">
            <Check className="w-4 h-4" />
            Approved. <code className="font-mono">{approved.host}</code> is
            logging in as you.
          </p>
        ) : (
          <>
            <p className="text-muted-foreground mb-6">
              A machine ran <code className="font-mono">cvm login</code> and is
              waiting. Approve only if the code matches your terminal and the
              host is yours. It will act as you.
            </p>
            <dl className="mb-6 p-4 border rounded-lg space-y-2">
              <div className="flex gap-4">
                <dt className="w-16 text-muted-foreground">Code</dt>
                <dd className="font-mono text-lg">{request.userCode}</dd>
              </div>
              <div className="flex gap-4">
                <dt className="w-16 text-muted-foreground">Host</dt>
                <dd className="font-mono">{request.host}</dd>
              </div>
            </dl>
            {error !== null && (
              <p className="mb-4 text-destructive text-sm">{error}</p>
            )}
            <fetcher.Form method="post">
              <Button type="submit" disabled={fetcher.state !== "idle"}>
                <Terminal className="w-4 h-4" />
                Approve
              </Button>
            </fetcher.Form>
          </>
        )}
      </div>
    </div>
  );
}
