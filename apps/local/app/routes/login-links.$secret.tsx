import { Effect } from "effect";
import { signInWithLink } from "@/features/sign-in/sign-in.server";
import { LoginLinkForm } from "@/features/sign-in/login-link-form";
import { makeAction, makeLoader } from "@/services/route-action.server";
import type { Route } from "./+types/login-links.$secret";

export const meta: Route.MetaFunction = () => [{ title: "CVM - Sign in" }];

export const loader = makeLoader({ effect: () => Effect.succeed(null) });

export const action = makeAction({
  input: "none",
  effect: ({ request, params }) =>
    signInWithLink(request, params.secret ?? "", "/"),
});

export default function LoginLink() {
  return <LoginLinkForm />;
}
