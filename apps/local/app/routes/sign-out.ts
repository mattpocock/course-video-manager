import { signOut } from "@/features/sign-in/sign-in.server";
import { makeAction } from "@/services/route-action.server";

export const action = makeAction({
  input: "none",
  effect: ({ request }) => signOut(request),
});
