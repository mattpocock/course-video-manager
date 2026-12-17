import { Form, Link, useActionData, useNavigation } from "react-router";
import { Button } from "@/components/ui/button";
import { SignInShell, type SignInState } from "./sign-in-form";

export function LoginLinkForm() {
  const answer = useActionData<SignInState>();
  const navigation = useNavigation();
  const error = answer?.error ?? null;

  return (
    <SignInShell>
      {error === null ? (
        <>
          <p className="text-muted-foreground mb-6">
            You were handed a Login Link. Signing in spends it, and this device
            then stays signed in.
          </p>
          <Form method="post">
            <Button type="submit" disabled={navigation.state !== "idle"}>
              Sign in on this device
            </Button>
          </Form>
        </>
      ) : (
        <>
          <p role="alert" className="mb-6 text-destructive text-sm">
            {error}
          </p>
          <Link to="/sign-in" className="underline text-sm">
            Other ways to sign in
          </Link>
        </>
      )}
    </SignInShell>
  );
}
