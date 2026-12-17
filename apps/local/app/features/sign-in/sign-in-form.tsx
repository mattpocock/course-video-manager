import { useEffect } from "react";
import { useFetcher } from "react-router";
import { KeyRound, Link2, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { every } from "@/packages/clock";

export interface SignInState {
  readonly userCode: string | null;
  readonly error: string | null;
}

export interface SignInPageData {
  readonly notice: string | null;
  readonly userCode: string | null;
  readonly redirectTo: string;
}

export const COLLECT_POLL_MS = 2000;

export function SignInShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex items-start justify-center bg-background text-foreground">
      <div className="w-full max-w-lg p-8 mt-16">
        <h1 className="text-3xl font-bold mb-2 flex items-center gap-3">
          <KeyRound className="w-7 h-7" />
          Sign in
        </h1>
        {children}
      </div>
    </div>
  );
}

export function SignInForm({ page }: { page: SignInPageData }) {
  const fetcher = useFetcher<SignInState>();
  const userCode =
    fetcher.data === undefined ? page.userCode : fetcher.data.userCode;
  const error = fetcher.data?.error ?? null;
  const { submit } = fetcher;

  useEffect(() => {
    if (userCode === null) return;
    return every(COLLECT_POLL_MS, () => {
      void submit(
        { intent: "collect", redirectTo: page.redirectTo },
        { method: "post" }
      );
    });
  }, [userCode, page.redirectTo, submit]);

  return (
    <SignInShell>
      <p className="text-muted-foreground mb-6">
        This device asks once, then stays signed in. It signs out by itself
        after 90 days unused.
      </p>

      {page.notice !== null && (
        <p
          role="status"
          className="mb-6 p-3 rounded-lg border border-amber-500/50 bg-amber-500/10 text-sm"
        >
          {page.notice}
        </p>
      )}

      {error !== null && (
        <p role="alert" className="mb-6 text-destructive text-sm">
          {error}
        </p>
      )}

      <section className="mb-8 p-4 border rounded-lg">
        <h2 className="font-semibold mb-1 flex items-center gap-2">
          <Link2 className="w-4 h-4" />
          With a Login Link
        </h2>
        <p className="text-sm text-muted-foreground mb-3">
          An Admin made you one. It works once, within 15 minutes.
        </p>
        <fetcher.Form method="post" className="flex items-end gap-3">
          <input type="hidden" name="intent" value="link" />
          <input type="hidden" name="redirectTo" value={page.redirectTo} />
          <div className="flex-1">
            <Label htmlFor="login-link" className="sr-only">
              Login Link
            </Label>
            <Input
              id="login-link"
              name="link"
              placeholder="Paste the Login Link"
              autoComplete="off"
              required
            />
          </div>
          <Button type="submit" disabled={fetcher.state !== "idle"}>
            Sign in
          </Button>
        </fetcher.Form>
      </section>

      <section className="p-4 border rounded-lg">
        <h2 className="font-semibold mb-1 flex items-center gap-2">
          <Terminal className="w-4 h-4" />
          From a device that is signed in
        </h2>
        {userCode === null ? (
          <>
            <p className="text-sm text-muted-foreground mb-3">
              Get a code, then approve it where you are already signed in.
            </p>
            <fetcher.Form method="post">
              <input type="hidden" name="intent" value="request" />
              <Button
                type="submit"
                variant="outline"
                disabled={fetcher.state !== "idle"}
              >
                Get a code
              </Button>
            </fetcher.Form>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground mb-3">
              On a machine where <code className="font-mono">cvm</code> is
              logged in, run:
            </p>
            <pre className="mb-3 p-3 rounded bg-muted font-mono text-sm">
              cvm login approve {userCode}
            </pre>
            <p className="text-sm text-muted-foreground">
              Or open{" "}
              <code className="font-mono">/login-requests/{userCode}</code> in a
              browser that is signed in. This page signs in by itself once it is
              approved. The code lasts 10 minutes.
            </p>
          </>
        )}
      </section>

      <p className="mt-8 text-xs text-muted-foreground">
        No way in yet? On the author's machine,{" "}
        <code className="font-mono">cvm admin login-link &lt;name&gt;</code>{" "}
        prints a Login Link.
      </p>
    </SignInShell>
  );
}
